#!/usr/bin/env python3
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import os
import plistlib
import re
import signal
import subprocess
import sys
import time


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
    app_keyword: str, self_pid: int, script_name: str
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
    if not keyword_lower:
        return set(), {}

    bundle_marker = f"{keyword_lower}.app/"
    exec_pattern = re.compile(
        rf"(?:^|/){re.escape(keyword_lower)}(?:\.app/|(?:[\s-]+helper)?(?:\s|$))"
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

        if bundle_marker in args_lower or exec_pattern.search(args_lower):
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
        description="监控 macOS 多进程应用在指定时间内的平均 CPU、GPU 与物理内存占用"
    )
    parser.add_argument("app_name", help='目标应用名称，例如 "Google Chrome" 或 "hibiki-player"')
    parser.add_argument(
        "-d", "--duration", type=int, default=600, help="总监控时长（秒），默认 600（10分钟）"
    )
    parser.add_argument(
        "-i", "--interval", type=int, default=2, help="采样间隔（整数秒），默认 2"
    )
    parser.add_argument(
        "--debug-gpu", action="store_true", help="输出每次采样匹配到的单进程及系统活跃 GPU 明细"
    )
    args = parser.parse_args()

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

    init_pids, init_names = find_target_pids(args.app_name, self_pid, script_name)

    print(f"目标应用: {args.app_name}")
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

    start_time = time.monotonic()
    end_time = start_time + args.duration

    with ThreadPoolExecutor(max_workers=2) as executor:
        while not stop_requested and time.monotonic() < end_time:
            pids_before, _ = find_target_pids(args.app_name, self_pid, script_name)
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
            pids_after, pid_names = find_target_pids(args.app_name, self_pid, script_name)
            pids = pids_before | pids_after

            total_cpu_pct = 0.0
            total_mem_mb = 0.0
            for pid in pids:
                if pid in top_metrics:
                    cpu_val, mem_val = top_metrics[pid]
                    total_cpu_pct += cpu_val
                    total_mem_mb += mem_val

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
            print(
                f"[{elapsed:>4d}s / {args.duration}s] "
                f"进程数: {active_count:<3d} | "
                f"CPU: {total_cpu_pct:>6.2f}% | "
                f"GPU: {total_gpu_pct:>6.2f}% | "
                f"内存(Footprint): {total_mem_mb:>8.2f} MB"
            )
            if args.debug_gpu:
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

    print("-" * 72)
    if not cpu_samples:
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

    print(f"统计完成（实际采样时长: {actual_duration:.1f} 秒，共 {len(cpu_samples)} 个采样点）")
    print(f"平均活跃进程数 : {avg_procs:.1f} 个")
    print(f"CPU 占用率     : 平均 {avg_cpu:.2f}%  | 峰值 {max_cpu:.2f}%")
    print(f"GPU 占用率     : 平均 {avg_gpu:.2f}%  | 峰值 {max_gpu:.2f}%")
    print(f"物理内存占用   : 平均 {avg_mem:.2f} MB | 峰值 {max_mem:.2f} MB")


if __name__ == "__main__":
    main()
