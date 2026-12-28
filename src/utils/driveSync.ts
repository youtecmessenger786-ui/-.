import type { Product, ShoppingNote, StockMovement } from "../types";

export const DRIVE_BACKUP_FILE_NAME = "tovary_backup_v1.json";

export interface DriveBackupPayload {
  version: 1;
  updatedAt: string;
  products: Product[];
  movements: StockMovement[];
  shoppingNotes?: ShoppingNote[];
}

export interface DriveBackupMeta {
  fileId: string;
  name: string;
  modifiedTime: string;
  sizeBytes: number;
}

export class DriveAuthError extends Error {
  constructor(message = "Срок доступа к Google Drive истёк. Войдите снова.") {
    super(message);
    this.name = "DriveAuthError";
  }
}

async function driveFetch(
  url: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<Response> {
  const res = await fetch(url, {
    cache: "no-store",
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new DriveAuthError();
  }
  return res;
}

async function parseDriveError(res: Response, fallback: string): Promise<Error> {
  let rawMessage = "";
  let reason = "";
  try {
    const body = (await res.json()) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    rawMessage = body.error?.message || "";
    reason = body.error?.errors?.[0]?.reason || body.error?.status || "";
  } catch {
    // ignore non-JSON body
  }

  const lower = `${reason} ${rawMessage}`.toLowerCase();

  if (
    res.status === 403 &&
    (lower.includes("accessnotconfigured") ||
      lower.includes("service_disabled") ||
      lower.includes("has not been used in project") ||
      lower.includes("api is disabled"))
  ) {
    return new Error(
      "В проекте Google Cloud не включён Google Drive API. Включите «Google Drive API» в настройках проекта и подождите 1–2 минуты."
    );
  }

  if (
    res.status === 403 &&
    (lower.includes("insufficientpermissions") ||
      lower.includes("insufficient_scope") ||
      lower.includes("insufficient authentication scopes"))
  ) {
    return new Error(
      "Не выдано разрешение на Google Drive. Нажмите «Выйти», войдите снова и поставьте галочку доступа к Google Drive."
    );
  }

  if (rawMessage) {
    return new Error(`${fallback} (${res.status}: ${rawMessage})`);
  }
  return new Error(`${fallback} (${res.status})`);
}

export async function findDriveBackup(
  accessToken: string
): Promise<DriveBackupMeta | null> {
  const query = encodeURIComponent(
    `name = '${DRIVE_BACKUP_FILE_NAME}' and trashed = false`
  );
  const fields = encodeURIComponent("files(id,name,modifiedTime,size)");
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=1`;

  const res = await driveFetch(url, accessToken);
  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось проверить файл в Google Drive");
  }

  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      modifiedTime?: string;
      size?: string;
    }>;
  };

  const file = data.files?.[0];
  if (!file) return null;

  return {
    fileId: file.id,
    name: file.name,
    modifiedTime: file.modifiedTime || "",
    sizeBytes: Number(file.size) || 0,
  };
}

export async function uploadDriveBackup(
  accessToken: string,
  payload: DriveBackupPayload,
  existingFileId?: string | null
): Promise<DriveBackupMeta> {
  const metadata = existingFileId
    ? { name: DRIVE_BACKUP_FILE_NAME }
    : { name: DRIVE_BACKUP_FILE_NAME, mimeType: "application/json" };

  const boundary = "tovary_drive_sync_boundary";
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(payload)}\r\n` +
    `--${boundary}--`;

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=multipart&fields=id,name,modifiedTime,size`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size";

  const res = await driveFetch(url, accessToken, {
    method: existingFileId ? "PATCH" : "POST",
    headers: {
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось сохранить копию в Google Drive");
  }

  const saved = (await res.json()) as {
    id: string;
    name: string;
    modifiedTime?: string;
    size?: string;
  };

  return {
    fileId: saved.id,
    name: saved.name,
    modifiedTime: saved.modifiedTime || new Date().toISOString(),
    sizeBytes: Number(saved.size) || 0,
  };
}

export async function downloadDriveBackup(
  accessToken: string,
  fileId: string
): Promise<DriveBackupPayload> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media`;
  const res = await driveFetch(url, accessToken);
  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось загрузить файл из Google Drive");
  }

  const parsed = (await res.json()) as Partial<DriveBackupPayload>;
  if (!Array.isArray(parsed.products)) {
    throw new Error("Файл в Google Drive повреждён или имеет неверный формат.");
  }

  return {
    version: 1,
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    products: parsed.products,
    movements: Array.isArray(parsed.movements) ? parsed.movements : [],
    shoppingNotes: Array.isArray(parsed.shoppingNotes) ? parsed.shoppingNotes : [],
  };
}

export async function findDeviceSyncFiles(
  accessToken: string,
  prefix = "dnevnik_sync_"
): Promise<DriveBackupMeta[]> {
  const query = encodeURIComponent(
    `name contains '${prefix}' and trashed = false`
  );
  const fields = encodeURIComponent("nextPageToken,files(id,name,modifiedTime,size)");
  const files:DriveBackupMeta[]=[];
  let cursor = "";
  do {
    const url = "https://www.googleapis.com/drive/v3/files?q="+query+"&fields="+fields+
      "&orderBy=modifiedTime%20desc&pageSize=100"+(cursor?"&pageToken="+encodeURIComponent(cursor):"");
    const res = await driveFetch(url,accessToken);
    if (!res.ok) throw await parseDriveError(res,"Не удалось получить список устройств");
    const data = await res.json();
    for (const f of data.files ?? []) {
      if (f.name.startsWith(prefix) && f.name.endsWith(".json"))
        files.push({fileId:f.id,name:f.name,modifiedTime:f.modifiedTime||"",sizeBytes:Number(f.size)||0});
    }
    cursor=data.nextPageToken||"";
  } while(cursor);
  return files;
}

export async function uploadDriveJsonFile(
  accessToken: string,
  fileName: string,
  payload: unknown,
  existingFileId?: string | null
): Promise<DriveBackupMeta> {
  const metadata = existingFileId
    ? { name: fileName }
    : { name: fileName, mimeType: "application/json" };

  const boundary = "dnevnik_sync_json_boundary";
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(payload)}\r\n` +
    `--${boundary}--`;

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingFileId
      )}?uploadType=multipart&fields=id,name,modifiedTime,size`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size";

  const res = await driveFetch(url, accessToken, {
    method: existingFileId ? "PATCH" : "POST",
    headers: {
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось отправить обновления в Google Drive");
  }

  const saved = (await res.json()) as {
    id: string;
    name: string;
    modifiedTime?: string;
    size?: string;
  };

  return {
    fileId: saved.id,
    name: saved.name,
    modifiedTime: saved.modifiedTime || new Date().toISOString(),
    sizeBytes: Number(saved.size) || 0,
  };
}

export async function downloadDriveJsonFile<T>(
  accessToken: string,
  fileId: string
): Promise<T> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media`;
  const res = await driveFetch(url, accessToken);
  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось прочитать файл обновлений с Google Drive");
  }
  return (await res.json()) as T;
}

export async function findDriveFileByName(
  accessToken: string,
  fileName: string
): Promise<DriveBackupMeta | null> {
  const escaped = fileName.replace(/'/g, "\\'");
  const query = encodeURIComponent(`name = '${escaped}' and trashed = false`);
  const fields = encodeURIComponent("files(id,name,modifiedTime,size)");
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=1`;

  const res = await driveFetch(url, accessToken);
  if (!res.ok) throw await parseDriveError(res,"Ошибка поиска файла");
  const data = (await res.json()) as {
    files?: Array<{ id: string; name: string; modifiedTime?: string; size?: string }>;
  };
  const file = data.files?.[0];
  if (!file) return null;
  return {
    fileId: file.id,
    name: file.name,
    modifiedTime: file.modifiedTime || "",
    sizeBytes: Number(file.size) || 0,
  };
}

export async function uploadDriveTextFile(
  accessToken: string,
  fileName: string,
  textContent: string
): Promise<DriveBackupMeta> {
  const existing = await findDriveFileByName(accessToken, fileName);
  if (existing) return existing;

  const boundary = "dnevnik_photo_boundary";
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify({ name: fileName, mimeType: "text/plain" })}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: text/plain; charset=UTF-8\r\n\r\n` +
    `${textContent}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size",
    accessToken,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось загрузить фото в Google Drive");
  }
  const saved = (await res.json()) as {
    id: string;
    name: string;
    modifiedTime?: string;
    size?: string;
  };
  return {
    fileId: saved.id,
    name: saved.name,
    modifiedTime: saved.modifiedTime || new Date().toISOString(),
    sizeBytes: Number(saved.size) || 0,
  };
}

export async function downloadDriveTextFile(
  accessToken: string,
  fileId: string
): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media`;
  const res = await driveFetch(url, accessToken);
  if (!res.ok) {
    throw await parseDriveError(res, "Не удалось скачать фото с Google Drive");
  }
  return await res.text();
}

export async function findDriveFilesByPrefix(
  accessToken: string,
  prefix: string
): Promise<DriveBackupMeta[]> {
  const escaped = prefix.replace(/'/g, "\\'");
  const query = encodeURIComponent(`name contains '${escaped}' and trashed = false`);
  const fields = encodeURIComponent("files(id,name,modifiedTime,size)");
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&pageSize=100`;

  const res = await driveFetch(url, accessToken);
  if (!res.ok) return [];
  const data = (await res.json()) as {
    files?: Array<{ id: string; name: string; modifiedTime?: string; size?: string }>;
  };
  return (data.files || [])
    .filter((f) => f.name.startsWith(prefix))
    .map((f) => ({
      fileId: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime || "",
      sizeBytes: Number(f.size) || 0,
    }));
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`;
  const res = await driveFetch(url, accessToken, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    throw await parseDriveError(res, "Не удалось удалить файл из Google Drive");
  }
}
