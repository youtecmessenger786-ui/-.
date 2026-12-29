// A page owns exactly one storage partition. Switching owners requires a new page.
// The v1 binding is read-only: never reassign pre-upgrade data to the next login.
export function identity(value?: string | null) {
  return value?.trim().toLowerCase() || "";
}
export function partition(owner: string, legacy: string) {
  const account = identity(owner);
  const original = identity(legacy);
  const suffix = original === account ? "" : account ? ":account:" + encodeURIComponent(account) : ":guest";
  return {
    account, database: "skladfoto_db_v1" + suffix,
    device: "dnevnik_device_id_v1" + suffix,
    dirty: "dnevnik_local_dirty_v1" + suffix,
    deletes: "dnevnik_sync_tombstones_v1" + suffix,
  };
}

export function matchesOwner(owner:string, ...emails:(string|null|undefined)[]) {
  return !!owner && emails.length > 0 && emails.every(email => identity(email) === owner);
}

export function savedOwner() {
  return localStorage.getItem("dnevnik_drive_enabled_v1") === "1"
    ? identity(localStorage.getItem("dnevnik_drive_email_v1")) : "";
}
export const profile = typeof window === "undefined" ? partition("", "") : partition(savedOwner(), localStorage.getItem("dnevnik_account"));
