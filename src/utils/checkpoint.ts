import type { DeviceSyncPayload as State } from "./multiDeviceSync";
import { type DriveBackupMeta, downloadDriveJsonFile, uploadDriveJsonFile } from "./driveSync";

export function orphanBackups(active: DriveBackupMeta[], backups: DriveBackupMeta[]) {
  const seen = new Set(active.map(file=>file.name.slice("dnevnik_sync_".length,-5)));
  return [...backups].sort((a,b)=>b.modifiedTime.localeCompare(a.modifiedTime)).filter(file=>{
    const match = /^dnevnik_backup_([a-zA-Z0-9-]+)_/.exec(file.name);
    if (!match || seen.has(match[1])) return false;
    seen.add(match[1]);
    return true;
  });
}

export function recoverLegacy(rows:State[],local:State["movements"]) {
  const history = [...local,...rows.flatMap(p=>p.movements)];
  let truncated = false;
  for (const row of rows) {
    if (row.completeJournal || row.movements.length !== 1500) continue;
    truncated = true;
    const ids = new Set(row.movements.map(m=>m.id));
    const oldest = row.movements.reduce((s,m)=>m.createdAt < s ? m.createdAt : s,row.movements[0].createdAt);
    const extra = history.filter(m=>!ids.has(m.id) && m.createdAt <= oldest && !row.deletedMovements?.[m.id]);
    // Legacy clients retained the balance but dropped the oldest journal entries.
    if (extra.length) row.movements = [...row.movements,...new Map(extra.map(m=>[m.id,m])).values()];
  }
  return truncated;
}

type Item = {id:string};
type Diff<T> = {put:T[]; remove:string[]};
type Head = Omit<State,"version"|"products"|"movements"|"shoppingNotes"> & {
  version:2; base:string;
  products:Diff<State["products"][number]>;
  movements:Diff<State["movements"][number]>;
  shoppingNotes:Diff<State["shoppingNotes"][number]>;
};

export function diff<T extends Item>(before:T[], after:T[]):Diff<T> {
  const old = new Map(before.map(row=>[row.id,row]));
  const put:T[] = [];
  for (const row of after) {
    const prev = old.get(row.id);
    if (!prev || (row !== prev && JSON.stringify(row)!==JSON.stringify(prev))) put.push(row);
    old.delete(row.id);
  }
  return {put, remove:[...old.keys()]};
}

export function apply<T extends Item>(before:T[], patch:Diff<T>):T[] {
  const next = new Map(before.map(row=>[row.id,row]));
  for (const id of patch.remove) next.delete(id);
  for (const row of patch.put) next.set(row.id,row);
  return [...next.values()];
}

export function makeHead(base:string, original:State, state:State):Head {
  return {...state,version:2,base,
    products:diff(original.products,state.products),
    movements:diff(original.movements,state.movements),
    shoppingNotes:diff(original.shoppingNotes,state.shoppingNotes)};
}
export function expand(base:State, head:Head):State {
  if (base.version!==1 || base.deviceId!==head.deviceId) throw new Error("Неверная копия");
  const {base:_,...fields}=head;
  return {...fields,version:1,products:apply(base.products,head.products),
    movements:apply(base.movements,head.movements),
    shoppingNotes:apply(base.shoppingNotes,head.shoppingNotes)};
}

// A head always points to an immutable checkpoint. An interrupted write leaves
// the previous head readable. No Drive file is deleted by the sync client.
const bases = new Map<string,State>();
const latest = new Map<string,string>();
function remember(id:string,state:State) {
  const old = latest.get(state.deviceId);
  if (old && old!==id) bases.delete(old);
  bases.set(id,state);
  latest.set(state.deviceId,id);
}
export async function readDevice(token:string,id:string) {
  const head = await downloadDriveJsonFile<Head|State>(token,id);
  if (head.version===1) return head;
  if (head.version!==2 || !head.base) throw new Error("Неизвестная версия");
  if (!head.deviceId || !head.products || !head.movements || !head.shoppingNotes)
    throw new Error("Неполный файл изменений");
  const base = bases.get(head.base) ?? await downloadDriveJsonFile<State>(token,head.base);
  const result = expand(base,head);
  remember(head.base,base);
  return result;
}

export async function saveDevice(token:string,name:string,state:State,fileId:string|null) {
  let id = latest.get(state.deviceId);
  let base = id && bases.get(id);
  if (!id || !base || base.updatedAt.slice(0,10)!==state.updatedAt.slice(0,10)
      || Math.abs(state.movements.length-base.movements.length)>=250) {
    const copy = await uploadDriveJsonFile(token,
      "dnevnik_backup_"+state.deviceId+"_"+state.updatedAt.replace(/[:.]/g,"-")+".json",state);
    id=copy.fileId;
    base=state;
    remember(id,state);
  }
  return uploadDriveJsonFile(token,name,makeHead(id,base,state),fileId);
}
