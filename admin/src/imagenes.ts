// Achica la foto en el navegador antes de subirla: WebP de 1600 px de lado mayor como máximo (nítida a 2× en
// una ficha de 800 px), sin metadatos (la ubicación GPS de la cámara no sale del equipo).

export const LADO_MAXIMO = 1600;
export const CALIDAD = 0.82;
const MAXIMO_ORIGINAL = 40 * 1024 * 1024;

export type ImagenLista = { blob: Blob; ancho: number; alto: number };

/** Medidas finales manteniendo la proporción. */
export function medidas(ancho: number, alto: number, lado = LADO_MAXIMO): { ancho: number; alto: number } {
  const escala = Math.min(1, lado / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * escala)), alto: Math.max(1, Math.round(alto * escala)) };
}

export async function achicarAWebp(archivo: File): Promise<ImagenLista> {
  if (!archivo.type.startsWith('image/')) throw new Error('Elige una imagen (JPG, PNG, WebP o HEIC si tu navegador la abre).');
  if (archivo.size > MAXIMO_ORIGINAL) throw new Error('La foto pesa más de 40 MB. Elige una más liviana.');
  let mapa: ImageBitmap;
  try {
    mapa = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Tu navegador no pudo abrir esa imagen. Prueba con JPG o PNG.');
  }
  const { ancho, alto } = medidas(mapa.width, mapa.height);
  const lienzo = document.createElement('canvas');
  lienzo.width = ancho;
  lienzo.height = alto;
  const contexto = lienzo.getContext('2d');
  if (!contexto) throw new Error('Tu navegador no permite procesar imágenes.');
  contexto.imageSmoothingQuality = 'high';
  contexto.drawImage(mapa, 0, 0, ancho, alto);
  mapa.close();
  const blob = await new Promise<Blob | null>(resolve => lienzo.toBlob(resolve, 'image/webp', CALIDAD));
  if (!blob || blob.type !== 'image/webp') throw new Error('Tu navegador no puede guardar WebP. Usa Chrome, Edge, Firefox o Safari 16+.');
  return { blob, ancho, alto };
}

/** Nombre único y seguro para el archivo subido. */
export function nombreArchivo(destino: string, clave: string | null): string {
  const base = `${destino}${clave ? '-' + clave : ''}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const azar = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
  return `${base || 'imagen'}-${Date.now().toString(36)}-${azar}.webp`;
}
