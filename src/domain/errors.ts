/** A business rule refused the request. The message is safe to show to the user. */
export class RuleViolation extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RuleViolation";
  }
}
