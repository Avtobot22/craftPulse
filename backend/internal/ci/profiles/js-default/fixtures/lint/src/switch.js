export function fallthrough(value, log) {
  switch (value) {
    case 1:
      log(1);
    case 2:
      log(2);
  }
}

export function separate(value, log) {
  switch (value) {
    case 1:
      log(1);
      break;
    case 2:
      log(2);
  }
}
