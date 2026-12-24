export async function compressImageFile(
  file: File,
  maxSide = 560,
  quality = 0.78
): Promise<{ dataUrl: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать файл изображения."));
    reader.onload = () => {
      const src = typeof reader.result === "string" ? reader.result : "";
      if (!src) {
        reject(new Error("Пустое изображение."));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error("Не удалось обработать изображение."));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ dataUrl: src, mimeType: file.type || "image/jpeg" });
          return;
        }

        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        resolve({ dataUrl, mimeType: "image/jpeg" });
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
