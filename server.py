#!/usr/bin/env python3
# ============================================================
# server.py — 本地静态文件服务器（仅用于开发/演示便利）
#
# 游戏本身按规范要求可通过双击 index.html (file://) 运行；
# 这个脚本只是提供一个 http://127.0.0.1:8765 入口，避免某些
# 浏览器对 file:// 的限制（如 localStorage 跨域策略）。
#
# 零依赖：仅使用 Python 标准库。
# 用法：
#   python3 server.py              # 默认 127.0.0.1:8765
#   python3 server.py 9000         # 指定端口
#   python3 server.py --no-open    # 不自动开浏览器
# ============================================================

import argparse
import http.server
import os
import socketserver
import subprocess
import sys
import time
import webbrowser
from pathlib import Path

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
DIRECTORY = Path(__file__).resolve().parent


def make_handler(directory: Path):
    """返回一个 SimpleHTTPRequestHandler 子类，将工作目录限制为项目根。"""
    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(directory), **kwargs)

        def end_headers(self):
            # 禁用缓存，开发时改了代码立即生效
            self.send_header("Cache-Control", "no-store, must-revalidate")
            super().end_headers()

        def log_message(self, format, *args):
            # 简化日志：只打印方法、路径、状态码
            sys.stderr.write(
                "[%s] %s - %s\n" % (self.log_date_time_string(), self.address_string(), format % args)
            )

    return Handler


def find_pids_on_port(port: int) -> list[int]:
    """返回占用指定端口的进程 PID 列表（macOS/Linux 兼容）。"""
    try:
        out = subprocess.check_output(
            ["lsof", "-ti", ":%d" % port],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        if not out:
            return []
        return [int(line) for line in out.splitlines() if line.strip().isdigit()]
    except (subprocess.CalledProcessError, FileNotFoundError, ValueError):
        return []


def kill_pids(pids: list[int]) -> int:
    """先 SIGTERM，0.5s 后仍存活则 SIGKILL。返回成功终结的数量。"""
    killed = 0
    for pid in pids:
        try:
            os.kill(pid, 15)  # SIGTERM
        except ProcessLookupError:
            continue
        except PermissionError:
            print("[server] 无权限终结 PID %d（跳过）" % pid, file=sys.stderr)
            continue

        # 等待 0.5s 让进程优雅退出
        for _ in range(10):
            try:
                os.kill(pid, 0)  # 检查是否仍存活
            except ProcessLookupError:
                killed += 1
                break
            time.sleep(0.05)
        else:
            # 仍存活 → SIGKILL
            try:
                os.kill(pid, 9)  # SIGKILL
                killed += 1
            except ProcessLookupError:
                pass
            except PermissionError:
                print("[server] 无权限强制终结 PID %d（跳过）" % pid, file=sys.stderr)
    return killed


def start_server(host: str, port: int, directory: Path, open_browser: bool) -> None:
    """启动 HTTP 服务器（不处理端口冲突，调用方负责）。"""
    handler = make_handler(directory)
    url = "http://%s:%d/" % (host, port)
    with socketserver.TCPServer((host, port), handler) as httpd:
        httpd.allow_reuse_address = True
        print("=" * 56)
        print("  Texas Hold'em Solo Trainer")
        print("=" * 56)
        print("  serving from: %s" % directory)
        print("  listening on: http://%s:%d/" % (host, port))
        print("  press Ctrl+C to stop")
        print("=" * 56)
        if open_browser:
            try:
                webbrowser.open(url)
            except Exception:
                pass
        httpd.serve_forever()


def main():
    parser = argparse.ArgumentParser(description="Texas Hold'em Solo Trainer — local server")
    parser.add_argument("port", nargs="?", type=int, default=DEFAULT_PORT,
                        help="端口号（默认 %d）" % DEFAULT_PORT)
    parser.add_argument("--host", default=DEFAULT_HOST,
                        help="绑定地址（默认 %s）" % DEFAULT_HOST)
    parser.add_argument("--no-open", action="store_true",
                        help="不要自动打开浏览器")
    parser.add_argument("--force", action="store_true", default=True,
                        help="端口被占用时自动终结占用进程（默认启用）")
    parser.add_argument("--no-force", dest="force", action="store_false",
                        help="端口被占用时报错退出，不自动终结")
    args = parser.parse_args()

    try:
        start_server(args.host, args.port, DIRECTORY, open_browser=not args.no_open)
    except KeyboardInterrupt:
        print("\n[server] stopped by user")
        sys.exit(0)
    except OSError as e:
        # 端口被占用：errno 48 (macOS EADDRINUSE) / 98 (Linux EADDRINUSE)
        is_in_use = e.errno in (48, 98)
        if not is_in_use or not args.force:
            print("[server] failed to start: %s" % e, file=sys.stderr)
            if is_in_use:
                print("[server] 端口 %d 已被占用。可用 --force 自动终结，或换端口："
                      "python3 server.py <port>" % args.port, file=sys.stderr)
            sys.exit(1)

        # 自动终结占用进程后重试一次
        pids = find_pids_on_port(args.port)
        if not pids:
            print("[server] 端口 %d 被占用但无法定位占用进程（lsof 未返回 PID），"
                  "请手动检查" % args.port, file=sys.stderr)
            sys.exit(1)

        print("[server] 端口 %d 被占用，正在终结占用进程：%s"
              % (args.port, ", ".join(str(p) for p in pids)))
        killed = kill_pids(pids)
        if killed < len(pids):
            print("[server] 仅终结 %d/%d 个进程，仍有占用，启动失败" % (killed, len(pids)),
                  file=sys.stderr)
            sys.exit(1)

        # 给系统一点时间释放端口
        time.sleep(0.3)

        try:
            start_server(args.host, args.port, DIRECTORY, open_browser=not args.no_open)
        except OSError as e2:
            print("[server] 终结占用进程后仍无法启动: %s" % e2, file=sys.stderr)
            sys.exit(1)


if __name__ == "__main__":
    main()
