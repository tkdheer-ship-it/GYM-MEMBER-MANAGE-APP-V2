/** HTTP 2xx is reserved for a complete run; GitHub Actions curl --fail sees 503. */
export function automationJobHttpStatus(input: { incomplete: boolean }): 200 | 503 {
  return input.incomplete ? 503 : 200;
}
