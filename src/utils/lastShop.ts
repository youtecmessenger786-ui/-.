// Remember only the local partition, never an OAuth credential.
const enabled = "dnevnik_drive_enabled_v1";
const email = "dnevnik_drive_email_v1";
const legacy = "dnevnik_account";
type Choice = {account:string; original:string};

export function resolveChoice(flag:string|null, address:string|null, original:string|null, backup?:Choice):Choice {
  const owner = original ?? backup?.original ?? "";
  const selected = flag === "0" ? "" : (flag === "1" ? address?.trim() : "") || backup?.account || "";
  return {account:selected.toLowerCase(), original:owner};
}

async function preference(write?:Choice):Promise<Choice|undefined> {
  return new Promise((resolve,reject)=>{
    const request = indexedDB.open("dnevnik_preferences_v1",1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("settings",write ? "readwrite" : "readonly");
      const store = tx.objectStore("settings");
      const read = write ? undefined : store.get("selected");
      if (write) store.put(write,"selected");
      tx.oncomplete = () => { db.close(); resolve(read?.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

export async function rememberShop(account:string) {
  await preference({account,original:localStorage.getItem(legacy) || ""});
}

export async function restoreShop() {
  const backup = await preference();
  const choice = resolveChoice(localStorage.getItem(enabled),localStorage.getItem(email),
    localStorage.getItem(legacy),backup);
  if (choice.original && !localStorage.getItem(legacy)) localStorage.setItem(legacy,choice.original);
  if (choice.account) {
    localStorage.setItem(email,choice.account);
    localStorage.setItem(enabled,"1");
  } else localStorage.removeItem(email);
  if (backup?.account !== choice.account || backup.original !== choice.original)
    await rememberShop(choice.account);
}
