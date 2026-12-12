export function swallowed(work: () => void) {
  try {
    work();
  } finally {
    return true;
  }
}

export function propagated(work: () => void, cleanup: () => void) {
  try {
    work();
  } finally {
    cleanup();
  }
  return true;
}
