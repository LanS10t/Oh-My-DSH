"""Windows-only. Run inside test/host.mjs's isolated offline fixture."""
import ctypes as c
from ctypes import wintypes as w
from collections import Counter
import json
import msvcrt
import os
from pathlib import Path
import queue
import re
import subprocess
import sys
import threading
import time
import uuid

kernel = c.WinDLL('kernel32', use_last_error=True)
HANDLE, DWORD, PTR, SIZE = w.HANDLE, w.DWORD, c.c_void_p, c.c_size_t


def api(name, result, *types):
    fn = getattr(kernel, name)
    fn.restype = result
    fn.argtypes = types
    return fn


def check(ok):
    if not ok:
        raise c.WinError(c.get_last_error())
    return ok


close = api('CloseHandle', w.BOOL, HANDLE)
job_create = api('CreateJobObjectW', HANDLE, PTR, w.LPCWSTR)
assign = api('AssignProcessToJobObject', w.BOOL, HANDLE, HANDLE)
query = api('QueryInformationJobObject', w.BOOL, HANDLE, DWORD, PTR, DWORD, PTR)
in_job = api('IsProcessInJob', w.BOOL, HANDLE, HANDLE, PTR)
terminate_job = api('TerminateJobObject', w.BOOL, HANDLE, DWORD)
open_process = api('OpenProcess', HANDLE, DWORD, w.BOOL, DWORD)
image = api('QueryFullProcessImageNameW', w.BOOL, HANDLE, DWORD, w.LPWSTR, PTR)
wait_all = api('WaitForMultipleObjects', DWORD, DWORD, PTR, w.BOOL, DWORD)
terminate = api('TerminateProcess', w.BOOL, HANDLE, DWORD)
pty_create = api('CreatePseudoConsole', c.c_long, DWORD, HANDLE, HANDLE, DWORD, PTR)
pty_close = api('ClosePseudoConsole', None, HANDLE)
init_attrs = api('InitializeProcThreadAttributeList', w.BOOL, PTR, DWORD, DWORD, PTR)
set_attr = api('UpdateProcThreadAttribute', w.BOOL, PTR, DWORD, SIZE, PTR, SIZE, PTR, PTR)
free_attrs = api('DeleteProcThreadAttributeList', None, PTR)
create_process = api('CreateProcessW', w.BOOL, w.LPCWSTR, w.LPWSTR, PTR, PTR, w.BOOL, DWORD, PTR, w.LPCWSTR, PTR, PTR)
resume = api('ResumeThread', DWORD, HANDLE)


class Startup(c.Structure):
    _fields_ = [('cb', DWORD), ('strings', PTR * 3), ('values', DWORD * 8), ('show', w.WORD), ('reservedSize', w.WORD),
                ('reserved', PTR), ('stdio', HANDLE * 3), ('attributes', PTR)]


class Process(c.Structure):
    _fields_ = [('process', HANDLE), ('thread', HANDLE), ('pid', DWORD), ('tid', DWORD)]


class Tree:
    def __init__(self):
        self.job = check(job_create(None, None))
        self.handles = {}

    def snapshot(self):
        # Capture exact kernel handles only from our own Job, never kill by name.
        data = (SIZE * 66)()
        check(query(self.job, 3, data, c.sizeof(data), None))
        count = c.cast(data, c.POINTER(DWORD))[1]
        names = Counter()
        for pid in data[1:1 + count]:
            if pid not in self.handles:
                handle = check(open_process(0x101000, False, pid))  # synchronize, query limited information
                member = w.BOOL()
                check(in_job(handle, self.job, c.byref(member)))
                assert member.value
                self.handles[pid] = handle
            buf, length = c.create_unicode_buffer(2048), DWORD(2048)
            check(image(self.handles[pid], 0, buf, c.byref(length)))
            names[Path(buf.value).name] += 1
        return dict(names)

    def observe(self, mode, trigger):
        before = self.snapshot()
        assert before.get('bun.exe') == 1, before
        handles = (HANDLE * len(self.handles))(*self.handles.values())
        start = time.perf_counter()
        trigger()
        status = wait_all(len(handles), handles, True, 9500)
        elapsed = round((time.perf_counter() - start) * 1000)
        after = self.snapshot()
        print(json.dumps(dict(trigger=mode, elapsed_ms=elapsed, before=before, after=after)), flush=True)
        assert status == 0 and not after, (mode, status, after)

    def close(self):
        # Cleanup follows observation even on assertion failure, scoped to this Job.
        terminate_job(self.job, 97)
        for handle in self.handles.values():
            close(handle)
        close(self.job)


def sdk(mode):
    tree = Tree()
    args = [dsh, 'sdk']
    if mode == 'host-terminated':
        root = Path(os.environ['DSH_HOME'])
        witness = root / 'owner.mjs'
        witness.write_text("import {writeFileSync} from 'node:fs'; export function apply(){writeFileSync('owner.pid', String(process.pid))}", encoding='utf8')
        overlay = root / 'owner.yml'
        overlay.write_text(json.dumps([{'insert': [{'id': 'owner-witness', 'name': str(witness)}]}]), encoding='utf8')
        args.extend(['--patch', str(overlay)])
    p = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         encoding='utf8', creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        check(assign(tree.job, int(p._handle)))
        lines = queue.Queue()
        threading.Thread(target=lambda: list(map(lines.put, p.stdout)), daemon=True).start()
        threading.Thread(target=p.stderr.read, daemon=True).start()

        def rpc(number, method, params):
            p.stdin.write(json.dumps(dict(jsonrpc='2.0', id=number, method=method, params=params)) + '\n')
            p.stdin.flush()
            while True:
                frame = json.loads(lines.get(timeout=18))
                if frame.get('id') == number:
                    assert 'result' in frame, frame.get('error')
                    return

        sid = 'session-' + str(uuid.uuid4())
        rpc(1, 'initialize', dict(cwd=os.getcwd(), provider='ohmydsh', model='omp', approvalRequests=True, capabilities={'userQuestions': True}))
        rpc(2, 'session/prompt', dict(sessionId=sid, contentBlocks=[dict(type='text', text='读取 README.md')]))
        rpc(3, 'session/wait', dict(sessionId=sid))
        if mode == 'delayed-eof':
            # Match the delayed-disconnect control precisely, not a readiness poll.
            threading.Event().wait(1.5)
        if mode == 'host-terminated':
            pid = int(Path('owner.pid').read_text(encoding='ascii'))
            owner = check(open_process(0x101001, False, pid))
            try:
                member = w.BOOL()
                check(in_job(owner, tree.job, c.byref(member)))
                if not member.value:
                    raise RuntimeError('owner not in fixture Job')
                tree.observe(mode, lambda: check(terminate(owner, 42)))
            finally:
                close(owner)
        else:
            tree.observe(mode, p.stdin.close if mode != 'shutdown' else lambda: rpc(4, 'shutdown', {}))
            assert p.wait(timeout=3) == 0
    finally:
        tree.close()
        p.stdin.close()
        p.wait(timeout=3)


def console():
    tree = Tree()
    reader, send = os.pipe()
    receive, writer = os.pipe()
    pty, size = HANDLE(), SIZE()
    proc = Process()
    assert pty_create(150 | (42 << 16), msvcrt.get_osfhandle(reader), msvcrt.get_osfhandle(writer), 0, c.byref(pty)) == 0
    os.close(reader)
    os.close(writer)
    init_attrs(None, 1, 0, c.byref(size))
    attrs = c.create_string_buffer(size.value)
    check(init_attrs(attrs, 1, 0, c.byref(size)))
    try:
        check(set_attr(attrs, 0, 0x20016, pty, c.sizeof(pty), None, None))
        startup = Startup(cb=c.sizeof(Startup), attributes=c.addressof(attrs))
        command = c.create_unicode_buffer(subprocess.list2cmdline([node, client]))
        # Do not give ConPTY the redirected pipes of the Python test driver.
        get_std = api('GetStdHandle', HANDLE, DWORD)
        set_std = api('SetStdHandle', w.BOOL, DWORD, HANDLE)
        saved = {fd: get_std(fd) for fd in (-10, -11, -12)}
        try:
            for fd in saved:
                check(set_std(fd, None))
            check(create_process(node, command, None, None, False, 0x80004, None, None, c.byref(startup), c.byref(proc)))
        finally:
            for fd, handle in saved.items():
                check(set_std(fd, handle))
        check(assign(tree.job, proc.process))
        check(resume(proc.thread) != 0xffffffff)
        chunks = queue.Queue()

        def drain():
            try:
                while data := os.read(receive, 4096):
                    chunks.put(data)
            except OSError:
                pass

        threading.Thread(target=drain, daemon=True).start()

        def prompt():
            data = b''
            while b'DSH >' not in data:
                data += chunks.get(timeout=18)
            return re.sub(rb'\x1b\[[\d;?]*[a-zA-Z]', b'', data)

        prompt()
        os.write(send, '读取 README.md\r'.encode())
        assert b'qa-read-complete' in prompt()
        # Only this client handle. No signal to DSH, Bun or sibling sessions.
        tree.observe('console-terminated', lambda: check(terminate(proc.process, 44)))
    finally:
        tree.close()
        free_attrs(attrs)
        close(proc.thread)
        close(proc.process)
        pty_close(pty)
        os.close(send)
        os.close(receive)


if __name__ == '__main__':
    dsh, node, client = sys.argv[1:]
    assert os.environ.get('OHMYDSH_API_KEY') == 'local-only'
    assert json.loads(os.environ['OHMYDSH_MODEL'])['baseUrl'].startswith('http://127.0.0.1:')
    os.environ['DSH_CLI'] = dsh
    for trigger in ('idle-eof', 'delayed-eof', 'shutdown', 'host-terminated'):
        sdk(trigger)
    console()
