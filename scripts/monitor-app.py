#!/usr/bin/env python3
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import subprocess
import sys
import time


def find_installer_artifact(installer_dir: str | None) -> dict[str, object] | None:
    """查找指定目录下的最新安装包并记录体积（MB）。"""
    if not installer_dir:
        return None
    base = Path(installer_dir)
    if not base.exists() or not base.is_dir():
        return None

    candidates = [
        p
        for p in base.rglob("*")
        if p.is_file() and p.suffix.lower() in {".exe", ".msi", ".dmg", ".appimage", ".deb"}
    ]
    if not candidates:
        return None

    latest = max(candidates, key=lambda p: p.stat().st_mtime)
    size_bytes = latest.stat().st_size
    return {
        "file": str(latest),
        "sizeBytes": size_bytes,
        "sizeMb": round(size_bytes / (1024 * 1024), 2),
    }


if sys.platform == "win32":
    _TH32CS_SNAPPROCESS = 0x00000002
    _PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    _PROCESS_VM_READ = 0x0010

    class _PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_void_p),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]

    class _PROCESS_MEMORY_COUNTERS_EX2(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
            ("PrivateUsage", ctypes.c_size_t),
            ("PrivateWorkingSetSize", ctypes.c_size_t),
            ("SharedCommitUsage", ctypes.c_uint64),
        ]

    class _PROCESS_MEMORY_COUNTERS_EX(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
            ("PrivateUsage", ctypes.c_size_t),
        ]

    class _FILETIME(ctypes.Structure):
        _fields_ = [
            ("dwLowDateTime", wintypes.DWORD),
            ("dwHighDateTime", wintypes.DWORD),
        ]

    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _psapi = ctypes.WinDLL("psapi", use_last_error=True)

    _kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    _kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    _kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    _kernel32.Process32FirstW.restype = wintypes.BOOL
    _kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESSENTRY32W)]
    _kernel32.Process32NextW.restype = wintypes.BOOL
    _kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel32.OpenProcess.restype = wintypes.HANDLE
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL
    _kernel32.GetProcessTimes.argtypes = [
        wintypes.HANDLE,
        ctypes.POINTER(_FILETIME),
        ctypes.POINTER(_FILETIME),
        ctypes.POINTER(_FILETIME),
        ctypes.POINTER(_FILETIME),
    ]
    _kernel32.GetProcessTimes.restype = wintypes.BOOL

    def _win32_snapshot_processes() -> tuple[dict[int, list[int]], dict[int, str]]:
        children_map: dict[int, list[int]] = defaultdict(list)
        pid_names: dict[int, str] = {}
        snap = _kernel32.CreateToolhelp32Snapshot(_TH32CS_SNAPPROCESS, 0)
        if snap == wintypes.HANDLE(-1).value or not snap:
            return children_map, pid_names
        try:
            entry = _PROCESSENTRY32W()
            entry.dwSize = ctypes.sizeof(entry)
            ok = _kernel32.Process32FirstW(snap, ctypes.byref(entry))
            while ok:
                pid = int(entry.th32ProcessID)
                ppid = int(entry.th32ParentProcessID)
                children_map[ppid].append(pid)
                pid_names[pid] = str(entry.szExeFile)
                ok = _kernel32.Process32NextW(snap, ctypes.byref(entry))
        finally:
            _kernel32.CloseHandle(snap)
        return children_map, pid_names

    def find_target_pids_windows(
        app_keyword: str, root_pid: int | None, self_pid: int
    ) -> tuple[set[int], dict[int, str]]:
        children_map, pid_names = _win32_snapshot_processes()
        seed_pids: set[int] = set()
        if root_pid is not None and root_pid in pid_names:
            seed_pids.add(root_pid)
        else:
            kw = app_keyword.lower().removesuffix(".exe").strip()
            if kw:
                for pid, name in pid_names.items():
                    if pid == self_pid:
                        continue
                    exe_stem = name.lower().removesuffix(".exe")
                    if kw in exe_stem:
                        seed_pids.add(pid)

        all_pids: set[int] = set()
        queue = list(seed_pids)
        while queue:
            curr = queue.pop()
            if curr not in all_pids and curr != self_pid:
                all_pids.add(curr)
                queue.extend(children_map.get(curr, []))
        return all_pids, pid_names

    def _filetime_to_100ns(ft: _FILETIME) -> int:
        return (int(ft.dwHighDateTime) << 32) | int(ft.dwLowDateTime)

    def sample_windows_process_metrics(pids: set[int]) -> dict[int, tuple[float, int]]:
        """返回 {pid: (private_working_set_mb, cpu_time_100ns)}。"""
        result: dict[int, tuple[float, int]] = {}
        for pid in pids:
            handle = _kernel32.OpenProcess(
                _PROCESS_QUERY_LIMITED_INFORMATION | _PROCESS_VM_READ, False, pid
            )
            if not handle:
                handle = _kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not handle:
                continue
            try:
                mem_mb = 0.0
                pmc2 = _PROCESS_MEMORY_COUNTERS_EX2()
                pmc2.cb = ctypes.sizeof(pmc2)
                if _psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc2), pmc2.cb):
                    mem_bytes = pmc2.PrivateWorkingSetSize or pmc2.PrivateUsage
                    mem_mb = mem_bytes / (1024.0 * 1024.0)
                else:
                    pmc = _PROCESS_MEMORY_COUNTERS_EX()
                    pmc.cb = ctypes.sizeof(pmc)
                    if _psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                        mem_mb = (pmc.PrivateUsage or pmc.WorkingSetSize) / (1024.0 * 1024.0)

                ct, et, kt, ut = _FILETIME(), _FILETIME(), _FILETIME(), _FILETIME()
                cpu_100ns = 0
                if _kernel32.GetProcessTimes(
                    handle,
                    ctypes.byref(ct),
                    ctypes.byref(et),
                    ctypes.byref(kt),
                    ctypes.byref(ut),
                ):
                    cpu_100ns = _filetime_to_100ns(kt) + _filetime_to_100ns(ut)

                result[pid] = (mem_mb, cpu_100ns)
            finally:
                _kernel32.CloseHandle(handle)
        return result


def run_windows_monitor(args: argparse.Namespace) -> None:
    interval_sec = max(1, args.interval)
    self_pid = os.getpid()
    stop_requested = False

    def handle_sigint(signum, frame):
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGINT, handle_sigint)

    init_pids, init_names = find_target_pids_windows(args.app_name or "", args.pid, self_pid)
    if not args.json:
        target_label = f"PID {args.pid}" if args.pid else args.app_name
        print(f"目标应用: {target_label} (Windows Private Working Set)")
        print(f"监控时长: {args.duration} 秒 | 采样间隔: {interval_sec} 秒")
        print(f"初始匹配进程数: {len(init_pids)} 个 (PID: {sorted(init_pids)})")
        print("-" * 72)

    cpu_samples: list[float] = []
    mem_mb_samples: list[float] = []
    proc_count_samples: list[int] = []
    last_process_breakdown: list[dict[str, object]] = []

    start_time = time.monotonic()
    end_time = start_time + max(1, args.duration)
    prev_metrics = sample_windows_process_metrics(init_pids)
    prev_ts = time.monotonic()

    while not stop_requested and time.monotonic() < end_time:
        remaining = end_time - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(interval_sec, remaining))

        pids, pid_names = find_target_pids_windows(args.app_name or "", args.pid, self_pid)
        curr_metrics = sample_windows_process_metrics(pids)
        curr_ts = time.monotonic()
        dt_sec = max(0.001, curr_ts - prev_ts)

        total_mem_mb = 0.0
        total_cpu_pct = 0.0
        breakdown: list[dict[str, object]] = []

        for pid in sorted(pids):
            if pid not in curr_metrics:
                continue
            mem_mb, cpu_100ns = curr_metrics[pid]
            total_mem_mb += mem_mb
            if pid in prev_metrics:
                delta_100ns = max(0, cpu_100ns - prev_metrics[pid][1])
                total_cpu_pct += ((delta_100ns / 1e7) / dt_sec) * 100.0
            breakdown.append(
                {
                    "name": pid_names.get(pid, "unknown"),
                    "pid": pid,
                    "privateWorkingSetMb": round(mem_mb, 2),
                }
            )

        prev_metrics = curr_metrics
        prev_ts = curr_ts

        cpu_samples.append(total_cpu_pct)
        mem_mb_samples.append(total_mem_mb)
        proc_count_samples.append(len(pids))
        last_process_breakdown = breakdown

        if not args.json:
            elapsed = int(curr_ts - start_time)
            print(
                f"[{elapsed:>4d}s / {args.duration}s] "
                f"进程数: {len(pids):<3d} | "
                f"CPU: {total_cpu_pct:>6.2f}% | "
                f"内存(Private WS): {total_mem_mb:>8.2f} MB"
            )

    if not mem_mb_samples:
        if args.json:
            print(json.dumps({"error": "no_samples"}))
        else:
            print("未采集到有效样本数据。")
        sys.exit(1)

    installer_info = find_installer_artifact(args.installer_dir)
    summary = {
        "actualDurationSec": round(time.monotonic() - start_time, 2),
        "avgCpuPct": round(sum(cpu_samples) / len(cpu_samples), 2),
        "avgPrivateWorkingSetMb": round(sum(mem_mb_samples) / len(mem_mb_samples), 2),
        "avgProcessCount": round(sum(proc_count_samples) / len(proc_count_samples), 2),
        "installer": installer_info,
        "maxCpuPct": round(max(cpu_samples), 2),
        "maxPrivateWorkingSetMb": round(max(mem_mb_samples), 2),
        "platform": "win32",
        "processes": last_process_breakdown,
        "samples": len(mem_mb_samples),
    }

    if args.json:
        print(json.dumps(summary))
        return

    print("-" * 72)
    print(f"统计完成（实际采样时长: {summary['actualDurationSec']} 秒，共 {summary['samples']} 个采样点）")
    print(f"平均活跃进程数 : {summary['avgProcessCount']} 个")
    print(f"CPU 占用率     : 平均 {summary['avgCpuPct']:.2f}%  | 峰值 {summary['maxCpuPct']:.2f}%")
    print(
        f"私有工作集内存 : 平均 {summary['avgPrivateWorkingSetMb']:.2f} MB | "
        f"峰值 {summary['maxPrivateWorkingSetMb']:.2f} MB"
    )
    if installer_info:
        print(f"安装包体积     : {installer_info['sizeMb']} MB ({installer_info['file']})")


def _resolve_webkit_xpc_pids(
    webkit_pids: set[int], target_pids: set[int], keyword_lower: str
) -> set[int]:
    """通过 launchctl procinfo 检查 com.apple.WebKit.* XPC 进程是否归属于目标应用。"""
    matched: set[int] = set()
    resp_pid_re = re.compile(r"responsible pid\s*=\s*(\d+)")
    resp_path_re = re.compile(r"responsible path\s*=\s*(.+)")

    for xpid in webkit_pids:
        try:
            info = subprocess.check_output(
                ["launchctl", "procinfo", str(xpid)],
                encoding="utf-8",
                errors="replace",
                stderr=subprocess.DEVNULL,
            )
        except subprocess.SubprocessError:
            continue

        m_pid = resp_pid_re.search(info)
        if m_pid and int(m_pid.group(1)) in target_pids:
            matched.add(xpid)
            continue

        m_path = resp_path_re.search(info)
        if m_path:
            rpath = m_path.group(1).strip().lower()
            if f"{keyword_lower}.app/" in rpath or os.path.basename(rpath) == keyword_lower:
                matched.add(xpid)

    return matched


def find_target_pids(
    app_keyword: str, self_pid: int, script_name: str, root_pid: int | None = None
) -> tuple[set[int], dict[int, str]]:
    """匹配目标 App 的所有主进程、Helper/Renderer/GPU 进程、派生子进程及关联 XPC 进程。"""
    try:
        out = subprocess.check_output(
            ["ps", "-axo", "pid=,ppid=,args="],
            encoding="utf-8",
            errors="replace",
            stderr=subprocess.DEVNULL,
        )
    except subprocess.SubprocessError:
        return set(), {}

    keyword_lower = app_keyword.lower().removesuffix(".app").strip()
    if not keyword_lower and root_pid is None:
        return set(), {}

    bundle_marker = f"{keyword_lower}.app/" if keyword_lower else ""
    exec_pattern = (
        re.compile(rf"(?:^|/){re.escape(keyword_lower)}(?:\.app/|(?:[\s-]+helper)?(?:\s|$))")
        if keyword_lower
        else None
    )

    children_map: dict[int, list[int]] = defaultdict(list)
    pid_names: dict[int, str] = {}
    seed_pids: set[int] = set()
    webkit_xpc_pids: set[int] = set()
    wrapper_pids: set[int] = {self_pid}

    for line in out.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = line.split(None, 2)
        if len(parts) < 3:
            continue
        try:
            pid = int(parts[0])
            ppid = int(parts[1])
        except ValueError:
            continue

        args = parts[2]
        args_lower = args.lower()
        children_map[ppid].append(pid)
        pid_names[pid] = os.path.basename(args.split()[0])

        if script_name and script_name in args:
            wrapper_pids.add(pid)
            continue

        if "com.apple.webkit." in args_lower:
            webkit_xpc_pids.add(pid)

        if root_pid is not None and pid == root_pid:
            seed_pids.add(pid)
        elif bundle_marker and (bundle_marker in args_lower or (exec_pattern and exec_pattern.search(args_lower))):
            seed_pids.add(pid)

    excluded_pids: set[int] = set()
    stack = list(wrapper_pids)
    while stack:
        curr = stack.pop()
        if curr not in excluded_pids:
            excluded_pids.add(curr)
            stack.extend(children_map.get(curr, []))

    all_target_pids: set[int] = set()
    queue = list(seed_pids - excluded_pids)
    while queue:
        curr = queue.pop()
        if curr not in all_target_pids and curr not in excluded_pids:
            all_target_pids.add(curr)
            queue.extend(children_map.get(curr, []))

    if all_target_pids and webkit_xpc_pids:
        xpc_matches = _resolve_webkit_xpc_pids(
            webkit_xpc_pids - excluded_pids, all_target_pids, keyword_lower
        )
        all_target_pids.update(xpc_matches)

    return all_target_pids, pid_names


def parse_top_mem_to_mb(mem_str: str) -> float:
    """将 macOS top 输出的 MEM 字符串（如 348M+、1.25G-、8192K）转换为 MB。"""
    cleaned = mem_str.strip().rstrip("+-")
    m = re.match(r"^([\d.]+)\s*([BKMGT]?)$", cleaned, re.IGNORECASE)
    if not m:
        return 0.0
    val = float(m.group(1))
    unit = m.group(2).upper()
    if unit == "G":
        return val * 1024.0
    if unit == "M" or unit == "":
        return val
    if unit == "K":
        return val / 1024.0
    if unit == "T":
        return val * 1024.0 * 1024.0
    if unit == "B":
        return val / (1024.0 * 1024.0)
    return 0.0


def sample_cpu_and_mem_via_top(interval_sec: int) -> dict[int, tuple[float, float]]:
    """通过 macOS 原生 top 采集所有进程的 %CPU 与物理内存 Footprint（MB）。"""
    try:
        out = subprocess.check_output(
            ["top", "-l", "2", "-s", str(interval_sec), "-stats", "pid,cpu,mem"],
            encoding="utf-8",
            errors="replace",
            stderr=subprocess.DEVNULL,
        )
    except subprocess.SubprocessError:
        return {}

    metrics: dict[int, tuple[float, float]] = {}
    header_count = 0
    header_re = re.compile(r"^\s*PID\s+%CPU\s+MEM\s*$")

    for line in out.splitlines():
        if header_re.match(line):
            header_count += 1
            continue
        if header_count < 2:
            continue
        parts = line.split()
        if len(parts) < 3:
            continue
        try:
            pid = int(parts[0])
            cpu_pct = float(parts[1])
            mem_mb = parse_top_mem_to_mb(parts[2])
            metrics[pid] = (cpu_pct, mem_mb)
        except ValueError:
            continue

    return metrics


def _extract_gpu_time_from_dict(d: dict) -> int:
    for k, v in d.items():
        if isinstance(k, str) and k.lower() == "accumulatedgputime" and isinstance(v, (int, float)):
            return int(v)
    return 0


def sample_gpu_via_ioreg_plist() -> dict[tuple[int, int], int]:
    """
    通过 ioreg XML Plist 读取 IOAccelerator 下每个 GPU Client 的累计执行时间（纳秒）。
    返回键为 (pid, IORegistryEntryID)，避免同进程多 Client 启停导致差值失真。
    """
    try:
        raw = subprocess.check_output(
            ["ioreg", "-a", "-r", "-c", "IOAccelerator", "-l"],
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
    except subprocess.SubprocessError:
        return {}

    if not raw.strip():
        return {}

    try:
        roots = plistlib.loads(raw)
    except Exception:
        return {}

    if isinstance(roots, dict):
        roots = [roots]
    if not isinstance(roots, list):
        return {}

    creator_re = re.compile(r"pid\s+(\d+)", re.IGNORECASE)
    client_gpu_ns: dict[tuple[int, int], int] = defaultdict(int)

    def walk(node: object, inherited_pid: int | None):
        if not isinstance(node, dict):
            return

        curr_pid = inherited_pid
        creator = node.get("IOUserClientCreator")
        if isinstance(creator, str):
            m = creator_re.search(creator)
            if m:
                curr_pid = int(m.group(1))

        entry_id = node.get("IORegistryEntryID", 0)
        if not isinstance(entry_id, int):
            entry_id = 0

        app_usage = node.get("AppUsage")
        found_app_usage = False
        if isinstance(app_usage, list):
            for item in app_usage:
                if not isinstance(item, dict):
                    continue
                item_pid = item.get("PID") or item.get("pid") or curr_pid
                gpu_ns = _extract_gpu_time_from_dict(item)
                if isinstance(item_pid, int) and gpu_ns >= 0:
                    client_gpu_ns[(item_pid, entry_id)] += gpu_ns
                    found_app_usage = True

        if not found_app_usage and curr_pid is not None:
            direct_ns = _extract_gpu_time_from_dict(node)
            if direct_ns > 0:
                client_gpu_ns[(curr_pid, entry_id)] += direct_ns

        children = node.get("IORegistryEntryChildren")
        if isinstance(children, list):
            for child in children:
                walk(child, curr_pid)

    for root in roots:
        walk(root, None)

    return dict(client_gpu_ns)


def sample_gpu_via_powermetrics_plist(interval_ms: int) -> tuple[dict[int, float], list[str]]:
    """
    在 sudo 权限下通过 powermetrics XML Plist 提取各 PID 的 GPU 占用百分比（100% = 1000 ms/s）。
    """
    try:
        raw = subprocess.check_output(
            [
                "powermetrics",
                "--samplers",
                "tasks,gpu_power",
                "--show-process-gpu",
                "--show-process-coalition",
                "-f",
                "plist",
                "-i",
                str(interval_ms),
                "-n",
                "1",
            ],
            stderr=subprocess.DEVNULL,
        )
    except subprocess.SubprocessError:
        return {}, []

    chunks = [c for c in raw.split(b"\x00") if c.strip()]
    if not chunks:
        return {}, []

    try:
        data = plistlib.loads(chunks[-1])
    except Exception:
        return {}, []

    pid_gpu_pct: dict[int, float] = {}
    gpu_keys_seen: set[str] = set()

    def parse_task_list(tasks: object):
        if not isinstance(tasks, list):
            return
        for task in tasks:
            if not isinstance(task, dict):
                continue
            pid = task.get("pid")
            if not isinstance(pid, int) or pid <= 0:
                continue
            for k, v in task.items():
                if not isinstance(k, str) or "gpu" not in k.lower():
                    continue
                gpu_keys_seen.add(k)
                if not isinstance(v, (int, float)):
                    continue
                kl = k.lower()
                if "ms_per_s" in kl:
                    pct = float(v) / 10.0
                elif "ns" in kl:
                    pct = (float(v) / (interval_ms * 1_000_000.0)) * 100.0
                else:
                    pct = float(v) / 10.0
                if pct > pid_gpu_pct.get(pid, 0.0):
                    pid_gpu_pct[pid] = pct

    parse_task_list(data.get("tasks"))
    coalitions = data.get("coalitions")
    if isinstance(coalitions, list):
        for coal in coalitions:
            if isinstance(coal, dict):
                parse_task_list(coal.get("tasks"))

    return pid_gpu_pct, sorted(gpu_keys_seen)


def main():
    parser = argparse.ArgumentParser(
        description="监控 macOS / Windows 多进程应用在指定时间内的平均 CPU、GPU 与私有内存占用"
    )
    parser.add_argument(
        "app_name",
        nargs="?",
        default="",
        help='目标应用名称，例如 "Google Chrome" 或 "hibiki-player"（提供 --pid 时可省略）',
    )
    parser.add_argument(
        "--pid",
        type=int,
        default=None,
        help="目标根进程 PID（Windows 下自动包含整个子进程树）",
    )
    parser.add_argument(
        "--extra-pids",
        type=str,
        default="",
        help="额外纳入统计的逗号分隔 PID（例如 macOS 下关联的 WebKit XPC 进程）",
    )
    parser.add_argument(
        "-d", "--duration", type=int, default=600, help="总监控时长（秒），默认 600（10分钟）"
    )
    parser.add_argument(
        "-i", "--interval", type=int, default=2, help="采样间隔（整数秒），默认 2"
    )
    parser.add_argument(
        "--installer-dir",
        type=str,
        default="dist/windows",
        help="用于统计安装包体积的目录（默认 dist/windows）",
    )
    parser.add_argument(
        "--json", action="store_true", help="以结构化 JSON 输出采样汇总"
    )
    parser.add_argument(
        "--debug-gpu", action="store_true", help="输出每次采样匹配到的单进程及系统活跃 GPU 明细"
    )
    args = parser.parse_args()

    if not args.app_name and args.pid is None:
        parser.error("必须提供 app_name 或 --pid 之一")

    if sys.platform == "win32":
        run_windows_monitor(args)
        return

    interval_sec = max(1, args.interval)
    self_pid = os.getpid()
    script_name = os.path.basename(__file__)
    use_powermetrics = os.geteuid() == 0
    gpu_source = (
        "ioreg IOAccelerator plist (primary) + powermetrics plist (verify)"
        if use_powermetrics
        else "ioreg IOAccelerator plist (non-root)"
    )

    stop_requested = False

    def handle_sigint(signum, frame):
        nonlocal stop_requested
        stop_requested = True

    signal.signal(signal.SIGINT, handle_sigint)

    extra_pids: set[int] = {
        int(tok) for tok in (args.extra_pids or "").split(",") if tok.strip().isdigit()
    }
    init_pids, init_names = find_target_pids(args.app_name, self_pid, script_name, args.pid)
    init_pids |= extra_pids
    target_label = f"PID {args.pid}" if args.pid is not None else args.app_name

    if not args.json:
        print(f"目标应用: {target_label}")
        print(f"监控时长: {args.duration} 秒 | 采样间隔: {interval_sec} 秒 | GPU 采集源: {gpu_source}")
        print(f"初始匹配进程数: {len(init_pids)} 个 (PID: {sorted(init_pids)})")
        if args.debug_gpu and init_pids:
            print("初始进程列表: " + ", ".join(f"{p}({init_names.get(p, '?')})" for p in sorted(init_pids)))
        if not init_pids:
            print("警告: 当前未检测到匹配进程，脚本将继续运行并在应用启动后自动纳入统计。")
        print("-" * 72)

    cpu_samples: list[float] = []
    gpu_samples: list[float] = []
    mem_mb_samples: list[float] = []
    proc_count_samples: list[int] = []
    last_process_breakdown: list[dict[str, object]] = []

    start_time = time.monotonic()
    end_time = start_time + args.duration

    with ThreadPoolExecutor(max_workers=2) as executor:
        while not stop_requested and time.monotonic() < end_time:
            pids_before, _ = find_target_pids(args.app_name, self_pid, script_name, args.pid)
            pids_before |= extra_pids
            gpu_clients_before = sample_gpu_via_ioreg_plist()
            t0_ns = time.monotonic_ns()

            if use_powermetrics:
                fut_top = executor.submit(sample_cpu_and_mem_via_top, interval_sec)
                fut_pm = executor.submit(sample_gpu_via_powermetrics_plist, interval_sec * 1000)
                top_metrics = fut_top.result()
                pm_gpu_map, pm_gpu_keys = fut_pm.result()
            else:
                top_metrics = sample_cpu_and_mem_via_top(interval_sec)
                pm_gpu_map, pm_gpu_keys = {}, []

            t1_ns = time.monotonic_ns()
            gpu_clients_after = sample_gpu_via_ioreg_plist()
            pids_after, pid_names = find_target_pids(args.app_name, self_pid, script_name, args.pid)
            pids_after |= extra_pids
            pids = pids_before | pids_after

            total_cpu_pct = 0.0
            total_mem_mb = 0.0
            breakdown: list[dict[str, object]] = []
            for pid in sorted(pids):
                if pid in top_metrics:
                    cpu_val, mem_val = top_metrics[pid]
                    total_cpu_pct += cpu_val
                    total_mem_mb += mem_val
                    breakdown.append(
                        {
                            "name": pid_names.get(pid, "?"),
                            "pid": pid,
                            "physicalFootprintMb": round(mem_val, 2),
                            "cpuPercent": round(cpu_val, 2),
                        }
                    )
            if breakdown:
                last_process_breakdown = breakdown

            dt_ns = max(1, t1_ns - t0_ns)
            all_ioreg_ns_delta: dict[int, int] = defaultdict(int)
            for (pid, entry_id), after_ns in gpu_clients_after.items():
                before_ns = gpu_clients_before.get((pid, entry_id))
                if before_ns is not None:
                    delta = after_ns - before_ns
                    if delta > 0:
                        all_ioreg_ns_delta[pid] += delta

            all_ioreg_pct = {
                pid: (delta_ns / dt_ns) * 100.0
                for pid, delta_ns in all_ioreg_ns_delta.items()
            }
            ioreg_per_pid = {p: v for p, v in all_ioreg_pct.items() if p in pids}

            ioreg_gpu_pct = sum(ioreg_per_pid.values())
            pm_gpu_pct = sum(pm_gpu_map.get(pid, 0.0) for pid in pids)

            # 优先使用 IOAccelerator 驱动原生累计时间增量；若为 0 则回退至 powermetrics
            total_gpu_pct = ioreg_gpu_pct if ioreg_gpu_pct > 0.0 else pm_gpu_pct

            active_count = len(pids_after)
            cpu_samples.append(total_cpu_pct)
            gpu_samples.append(total_gpu_pct)
            mem_mb_samples.append(total_mem_mb)
            proc_count_samples.append(active_count)

            elapsed = int(time.monotonic() - start_time)
            if not args.json:
                print(
                    f"[{elapsed:>4d}s / {args.duration}s] "
                    f"进程数: {active_count:<3d} | "
                    f"CPU: {total_cpu_pct:>6.2f}% | "
                    f"GPU: {total_gpu_pct:>6.2f}% | "
                    f"内存(Footprint): {total_mem_mb:>8.2f} MB"
                )
            if args.debug_gpu and not args.json:
                tracked_pids = {pid for pid, _ in gpu_clients_after.keys()}
                pm_hits = {p: round(pm_gpu_map[p], 2) for p in pids if pm_gpu_map.get(p, 0) > 0}
                io_hits = {p: round(v, 2) for p, v in ioreg_per_pid.items() if v > 0}
                sys_io_top = sorted(all_ioreg_pct.items(), key=lambda x: x[1], reverse=True)[:5]
                sys_pm_top = sorted(
                    ((p, v) for p, v in pm_gpu_map.items() if v > 0),
                    key=lambda x: x[1],
                    reverse=True,
                )[:5]
                sys_io_fmt = [f"{p}({pid_names.get(p, '?')}):{round(v, 2)}%" for p, v in sys_io_top]
                sys_pm_fmt = [f"{p}({pid_names.get(p, '?')}):{round(v, 2)}%" for p, v in sys_pm_top]
                print(
                    f"    [DEBUG GPU] target_ioreg={io_hits} (clients={len(gpu_clients_after)}, "
                    f"pids={len(tracked_pids)}) | target_pm={pm_hits} (pm_keys={pm_gpu_keys})"
                )
                print(f"    [DEBUG SYS] ioreg_top5={sys_io_fmt} | pm_top5={sys_pm_fmt}")

    if not cpu_samples:
        if args.json:
            print(json.dumps({"error": "No valid samples collected"}))
        else:
            print("未采集到有效样本数据。")
        sys.exit(1)

    actual_duration = time.monotonic() - start_time
    avg_cpu = sum(cpu_samples) / len(cpu_samples)
    max_cpu = max(cpu_samples)
    avg_gpu = sum(gpu_samples) / len(gpu_samples)
    max_gpu = max(gpu_samples)
    avg_mem = sum(mem_mb_samples) / len(mem_mb_samples)
    max_mem = max(mem_mb_samples)
    avg_procs = sum(proc_count_samples) / len(proc_count_samples)
    installer_info = find_installer_artifact(args.installer_dir)

    if args.json:
        summary = {
            "platform": "macos",
            "metric": "Physical Footprint (top + WebKit XPC)",
            "target": target_label,
            "durationSec": round(actual_duration, 2),
            "sampleCount": len(cpu_samples),
            "avgProcessCount": round(avg_procs, 2),
            "avgCpuPercent": round(avg_cpu, 2),
            "maxCpuPercent": round(max_cpu, 2),
            "avgGpuPercent": round(avg_gpu, 2),
            "maxGpuPercent": round(max_gpu, 2),
            "avgPrivateWorkingSetMb": round(avg_mem, 2),
            "maxPrivateWorkingSetMb": round(max_mem, 2),
            "processes": last_process_breakdown,
            "installer": installer_info,
        }
        print(json.dumps(summary, ensure_ascii=False))
        return

    print("-" * 72)
    print(f"统计完成（实际采样时长: {actual_duration:.1f} 秒，共 {len(cpu_samples)} 个采样点）")
    print(f"平均活跃进程数 : {avg_procs:.1f} 个")
    print(f"CPU 占用率     : 平均 {avg_cpu:.2f}%  | 峰值 {max_cpu:.2f}%")
    print(f"GPU 占用率     : 平均 {avg_gpu:.2f}%  | 峰值 {max_gpu:.2f}%")
    print(f"物理内存占用   : 平均 {avg_mem:.2f} MB | 峰值 {max_mem:.2f} MB")
    if installer_info:
        print(f"安装包体积     : {installer_info['sizeMb']} MB ({installer_info['file']})")


if __name__ == "__main__":
    main()
