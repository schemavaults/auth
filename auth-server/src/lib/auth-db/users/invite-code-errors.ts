/**
 * Thrown when a registration presents an invite code whose `max_uses` has
 * already been consumed. Surfaced by the register endpoint as a 400 rather
 * than a generic failure.
 */
export class InviteCodeExhaustedError extends Error {
  public constructor(
    public readonly invite_code: string,
    public readonly usages: number,
    public readonly max_uses: number,
  ) {
    super(
      `Invite code '${invite_code}' has reached its usage limit (${usages}/${max_uses})`,
    );
    this.name = "InviteCodeExhaustedError";
  }
}

/**
 * Thrown when a registration presents an invite code that a platform
 * administrator revoked. Surfaced by the register endpoint as a 400 rather
 * than a generic failure.
 */
export class InviteCodeRevokedError extends Error {
  public constructor(
    public readonly invite_code: string,
    public readonly revoked_at: number,
  ) {
    super(`Invite code '${invite_code}' was revoked`);
    this.name = "InviteCodeRevokedError";
  }
}
