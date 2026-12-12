def swallowed(work):
    try:
        work()
    finally:
        return True


def propagated(work, cleanup):
    try:
        work()
    finally:
        cleanup()
    return True
