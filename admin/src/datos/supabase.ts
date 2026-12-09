// Implementación de `Datos` sobre la API de Supabase (Auth + PostgREST + Storage), con fetch y sin supabase-js.
// La misma clase sirve para:
//   - local: `url: '/supabase'` → el emulador de demo/servidor/supabase-local.mjs (lo que se prueba hoy);
//   - Supabase: `url: 'https://<ref>.supabase.co'` y la clave anon del proyecto (la cuenta y el proyecto se crean aparte).
// Las reglas viven en la base (RLS, exigir_editor, guardar_lote, importar_lotes): aquí no se decide nada.
import { ErrorDatos, type Cambios, type CambioImportacion, type Carga, type Datos, type Destino, type Exportacion, type Lote,
  type Medio, type Proyecto, type ResultadoGuardar, type ResultadoImportacion, type Sesion, type Visita } from './tipos.ts';

export type ConfigSupabase = {
  /** Base de la API: `https://<ref>.supabase.co` o `/supabase` en local. */
  url: string;
  /** Clave anon (pública por diseño en Supabase; la seguridad la ponen la RLS y las funciones). */
  claveAnon: string;
  /** Bucket público de imágenes. */
  bucket?: string;
  /** Base para las URL públicas que se guardan (por defecto, `url`). */
  publico?: string;
  /** Para pruebas: otro fetch. */
  fetch?: typeof fetch;
};

// PostgREST manda `code` como texto ('42501'); Auth manda `code` numérico (el HTTP) y el motivo en `error_code`.
type ErrorApi = { code?: string | number; message?: string; msg?: string; error_code?: string; error?: string; error_description?: string };

function codigoDe(cuerpo: ErrorApi): string {
  return cuerpo.error_code ?? (typeof cuerpo.code === 'string' ? cuerpo.code : undefined) ?? cuerpo.error ?? '';
}

function mensajeDe(estado: number, cuerpo: ErrorApi): string {
  const codigo = codigoDe(cuerpo);
  if (codigo === 'invalid_credentials' || codigo === 'invalid_grant') return 'Correo o clave incorrectos.';
  if (codigo === 'PGRST301' || estado === 401) return 'Tu sesión venció. Vuelve a entrar.';
  if (codigo === '42501' || estado === 403) return 'No tienes acceso a este proyecto.';
  if (codigo === 'P0002') return 'Ese lote no existe en el proyecto.';
  // Los mensajes de las funciones de la base ya están en español y en palabras simples.
  if ((codigo === 'P0001' || codigo === '22023') && cuerpo.message) return cuerpo.message;
  if (estado === 413) return 'La imagen es demasiado grande (máximo 5 MB).';
  if (estado === 409) return 'Ya existe un archivo con ese nombre. Intenta de nuevo.';
  return cuerpo.message ?? cuerpo.msg ?? cuerpo.error_description ?? `El servidor respondió ${estado}.`;
}

export class DatosSupabase implements Datos {
  private config: Required<Omit<ConfigSupabase, 'fetch'>>;
  private pedir: typeof fetch;
  private sesion: Sesion | null = null;

  constructor(config: ConfigSupabase) {
    const url = config.url.replace(/\/+$/, '');
    this.config = { url, claveAnon: config.claveAnon, bucket: config.bucket ?? 'medios', publico: (config.publico ?? url).replace(/\/+$/, '') };
    this.pedir = config.fetch ?? ((entrada, opciones) => fetch(entrada, opciones));
  }

  private cabeceras(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.config.claveAnon,
      authorization: `Bearer ${this.sesion?.token ?? this.config.claveAnon}`,
      ...extra,
    };
  }

  private async llamar<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
    let respuesta: Response;
    try {
      respuesta = await this.pedir(`${this.config.url}${ruta}`, {
        ...opciones,
        headers: this.cabeceras(opciones.headers as Record<string, string> | undefined),
      });
    } catch {
      throw new ErrorDatos('No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.', 'RED', 0);
    }
    if (respuesta.status === 204) return undefined as T;
    const texto = await respuesta.text();
    let cuerpo: unknown = null;
    try { cuerpo = texto ? JSON.parse(texto) : null; } catch { cuerpo = { message: texto.slice(0, 200) }; }
    if (!respuesta.ok) {
      const error = (cuerpo ?? {}) as ErrorApi;
      throw new ErrorDatos(mensajeDe(respuesta.status, error), codigoDe(error) || String(respuesta.status), respuesta.status);
    }
    return cuerpo as T;
  }

  private rpc<T>(funcion: string, argumentos: Record<string, unknown>): Promise<T> {
    return this.llamar<T>(`/rest/v1/rpc/${funcion}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(argumentos),
    });
  }

  private tabla<T>(nombre: string, consulta: Record<string, string>): Promise<T[]> {
    return this.llamar<T[]>(`/rest/v1/${nombre}?${new URLSearchParams(consulta)}`, { method: 'GET' });
  }

  async entrar(correo: string, clave: string): Promise<Sesion> {
    const respuesta = await this.llamar<{ access_token: string; user: { id: string; email: string } }>(
      '/auth/v1/token?grant_type=password',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: correo.trim().toLowerCase(), password: clave }) },
    );
    this.sesion = { token: respuesta.access_token, usuario: { id: respuesta.user.id, correo: respuesta.user.email } };
    return this.sesion;
  }

  retomar(sesion: Sesion): void {
    this.sesion = sesion;
  }

  async salir(): Promise<void> {
    if (!this.sesion) return;
    try { await this.llamar('/auth/v1/logout', { method: 'POST' }); } finally { this.sesion = null; }
  }

  async proyectos(): Promise<Proyecto[]> {
    const propios = await this.tabla<{ proyecto: string }>('editores_proyecto', { select: 'proyecto' });
    if (!propios.length) return [];
    const todos = await this.tabla<Proyecto>('proyectos', { select: 'proyecto,nombre,campos', order: 'nombre.asc' });
    const mios = new Set(propios.map(p => p.proyecto));
    return todos.filter(p => mios.has(p.proyecto));
  }

  lotes(proyecto: string): Promise<Lote[]> {
    return this.tabla<Lote>('lotes', {
      select: 'codigo,sector,manzana,lote,estado,area_m2,precio_contado,planes,nota,revision',
      proyecto: `eq.${proyecto}`,
      order: 'codigo.asc',
    });
  }

  guardarLote(proyecto: string, codigo: string, revision: number, cambios: Cambios): Promise<ResultadoGuardar> {
    return this.rpc('guardar_lote', { p_proyecto: proyecto, p_codigo: codigo, p_revision: revision, p_cambios: cambios });
  }

  exportar(proyecto: string): Promise<Exportacion> {
    return this.rpc('exportar_lotes', { p_proyecto: proyecto });
  }

  importar(carga: Carga, soloRevisar: boolean, cambiosRevisados?: CambioImportacion[]): Promise<ResultadoImportacion> {
    const argumentos: Record<string, unknown> = { documento: carga, solo_revisar: soloRevisar };
    if (cambiosRevisados) argumentos.cambios_revisados = cambiosRevisados;
    return this.rpc('importar_lotes', argumentos);
  }

  async subirImagen(proyecto: string, archivo: string, imagen: Blob): Promise<string> {
    const ruta = `${encodeURIComponent(proyecto)}/${encodeURIComponent(archivo)}`;
    await this.llamar(`/storage/v1/object/${this.config.bucket}/${ruta}`, {
      method: 'POST',
      headers: { 'content-type': 'image/webp', 'cache-control': 'max-age=31536000' },
      body: imagen,
    });
    return `${this.config.publico}/storage/v1/object/public/${this.config.bucket}/${ruta}`;
  }

  registrarMedio(proyecto: string, destino: Destino, clave: string | null, url: string, titulo: string, ancho: number, alto: number): Promise<Medio> {
    return this.rpc('registrar_medio', {
      p_proyecto: proyecto, p_destino: destino, p_clave: destino === 'proyecto' ? null : clave, p_url: url,
      p_titulo: titulo, p_ancho: ancho, p_alto: alto,
    });
  }

  quitarMedio(proyecto: string, id: number): Promise<boolean> {
    return this.rpc('quitar_medio', { p_proyecto: proyecto, p_id: id });
  }

  medios(proyecto: string): Promise<Medio[]> {
    return this.tabla<Medio>('medios', {
      select: 'id,proyecto,destino,clave,url,titulo,ancho,alto,creado_en', proyecto: `eq.${proyecto}`, order: 'id.desc',
    });
  }

  visitas(proyecto: string): Promise<Visita[]> {
    return this.tabla<Visita>('visitas', {
      select: 'id,proyecto,lote,nombre,contacto,fecha,mensaje,creado_en', proyecto: `eq.${proyecto}`, order: 'fecha.asc,id.asc',
    });
  }
}
