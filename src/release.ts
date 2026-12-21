export const APP_VERSION = '1.0.19';
export const APP_BUILD = 21;

/** v1.0 is free with ads. Paid plans stay in the code until Play Billing ships. */
export function paidPlansEnabled(flag: string | undefined = import.meta.env.VITE_ENABLE_PAID_PLANS): boolean {
  return flag === 'true';
}

/** A public Play or landing URL. Empty until one exists, so invites never include a dead link. */
export function configuredShareUrl(value: string | undefined = import.meta.env.VITE_SHARE_URL): string {
  return (value ?? '').trim();
}
