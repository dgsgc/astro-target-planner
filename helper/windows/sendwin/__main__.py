"""The Windows Plan Sender: load a plan, open the send window, send it.

Invoked by Windows with the planner's link or a send file:

    pythonw -s -B -m sendwin "asiairplan://send#p=<base64url>"
    pythonw -s -B -m sendwin "asiairplan://read#r=<base64url>"   (read plans for the planner)
    pythonw -s -B -m sendwin "C:\\path\\to\\plans.asiairplan"
    pythonw -s -B -m sendwin               (opens empty: use the planner's Send)

It decodes the plan, starts a localhost server with the plan loaded, opens the
send page in an Edge app window, and stays up until the window is closed.
"""

import sys
import time

from . import core, paths, server


def load_plans(arg: str | None):
    """Returns (plans, host, rig name): the plans, and the ASIAIR address and rig name the
    planner carried in the file/link (to pre-fill the address), or None."""
    if not arg:
        return [], None, None
    try:
        if arg.startswith("asiairplan://"):
            data = core.decode_link(arg)
            if not data:
                return [], None, None
            return core.parse_plan_file(data, "the planner link"), core.file_host(data), core.file_rig_name(data)
        with open(arg, "rb") as f:
            data = f.read()
        return core.parse_plan_file(data, arg), core.file_host(data), core.file_rig_name(data)
    except core.PlanError:
        return [], None, None
    except OSError:
        return [], None, None


def main():
    arg = sys.argv[1] if len(sys.argv) > 1 else None
    read = None
    if arg and arg.lower().startswith("asiairplan://read"):
        # From the planner's Import targets: read the plans on the ASIAIR and hand them back.
        read = core.decode_read_link(arg) or {"bad": True}
        plans, link_host, link_name = [], read.get("host"), None
    else:
        plans, link_host, link_name = load_plans(arg)

    url, httpd, state = server.serve(plans, link_host=link_host, read=read, link_name=link_name)
    paths.open_app_window(url)

    # Stay up while the window is open: it pings; close on an explicit close
    # signal or after a spell with no ping (the window was shut).
    IDLE_LIMIT = 12.0
    try:
        while not state.shutdown.is_set():
            if time.time() - state.last_activity > IDLE_LIMIT:
                break
            time.sleep(1.0)
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()
