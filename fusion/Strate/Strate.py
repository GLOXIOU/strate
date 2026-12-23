import adsk.core
import adsk.fusion
import ctypes
import importlib.util
import json
import os
import sys
import threading
import time
import traceback

VERSION = '1.0.0'
HERE = os.path.dirname(os.path.abspath(__file__))
EVENT_ID = 'StrateJobEvent'


def base_dir():
    if sys.platform == 'win32':
        return os.path.join(os.environ['APPDATA'], 'Strate', 'bridge')
    return os.path.expanduser('~/Library/Application Support/Strate/bridge')


BASE = base_dir()
INBOX = os.path.join(BASE, 'in')
OUTBOX = os.path.join(BASE, 'out')
STATUS = os.path.join(BASE, 'status.json')

app = adsk.core.Application.get()
handlers = []
stop_flag = threading.Event()
busy = threading.Event()
state = {'job': None, 'id': None, 'since': 0, 'thread': None, 'ready': False}
kit_cache = {'mtime': None, 'module': None}


def write_json(path, data):
    tmp = '%s.%d.tmp' % (path, threading.get_ident())
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)
    for _ in range(40):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.01)
    os.replace(tmp, path)


def kit():
    path = os.path.join(HERE, 'kit.py')
    mtime = os.path.getmtime(path)
    if kit_cache['mtime'] != mtime:
        spec = importlib.util.spec_from_file_location('strate_kit', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        kit_cache.update(mtime=mtime, module=module)
    return kit_cache['module']


def run_job(path):
    name = os.path.splitext(os.path.basename(path))[0]
    t0 = time.time()
    try:
        with open(path, encoding='utf-8') as f:
            request = json.load(f)
        os.remove(path)
        state.update(job=request.get('op'), id=name, since=t0, thread=threading.get_ident())
        result = kit().handle(request)
        result.setdefault('ok', True)
    except BaseException as error:
        result = {'ok': False, 'error': str(error) or type(error).__name__, 'trace': traceback.format_exc()}
    result['seconds'] = round(time.time() - t0, 3)
    write_json(os.path.join(OUTBOX, name + '.json'), result)


class JobHandler(adsk.core.CustomEventHandler):
    def notify(self, args):
        try:
            path = args.additionalInfo
            if os.path.exists(path):
                run_job(path)
        except BaseException:
            pass
        finally:
            state.update(job=None, id=None, thread=None)
            busy.clear()


def cancel(job):
    os.remove(os.path.join(INBOX, job + '.cancel'))
    pending = os.path.join(INBOX, job + '.json')
    if state['id'] == job:
        ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(state['thread']), ctypes.py_object(KeyboardInterrupt))
    elif os.path.exists(pending):
        os.remove(pending)
        write_json(os.path.join(OUTBOX, job + '.json'), {'ok': False, 'error': 'interrupted', 'seconds': 0})


def poll(stop):
    beat = 0
    while not stop.is_set():
        now = time.time()
        try:
            if not state['ready']:
                state['ready'] = bool(app.isStartupComplete)
            if now - beat > 0.8:
                beat = now
                write_json(STATUS, {
                    'pid': os.getpid(), 'version': VERSION, 'fusion': app.version, 'ready': state['ready'],
                    'busy': busy.is_set(), 'job': state['job'], 'since': state['since'], 'at': now})
            names = sorted(os.listdir(INBOX))
            for n in names:
                if n.endswith('.cancel'):
                    cancel(n[:-7])
            if state['ready'] and not busy.is_set():
                jobs = [n for n in names if n.endswith('.json')]
                if jobs:
                    busy.set()
                    app.fireCustomEvent(EVENT_ID, os.path.join(INBOX, jobs[0]))
        except Exception:
            pass
        stop.wait(0.04)


def run(context):
    for d in (INBOX, OUTBOX):
        os.makedirs(d, exist_ok=True)
        for n in os.listdir(d):
            try:
                os.remove(os.path.join(d, n))
            except OSError:
                pass
    old = getattr(sys, '_strate_stop', None)
    if old:
        old.set()
    sys._strate_stop = stop_flag
    try:
        app.unregisterCustomEvent(EVENT_ID)
    except Exception:
        pass
    event = app.registerCustomEvent(EVENT_ID)
    handler = JobHandler()
    event.add(handler)
    handlers.append(handler)
    thread = threading.Thread(target=poll, args=(stop_flag,), daemon=True)
    thread.start()
    handlers.append(thread)


def stop(context):
    stop_flag.set()
    handlers[-1].join(1)
    try:
        app.unregisterCustomEvent(EVENT_ID)
    except Exception:
        pass
    handlers.clear()
    try:
        os.remove(STATUS)
    except OSError:
        pass
