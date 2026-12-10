import semilla from '../../../demo/semilla/semilla.json' with { type: 'json' };
import { almacenDemo, estadoInicial, UrlsFotos, type AlmacenDemo, type EstadoDemo, type FotoDemo } from '../../../compartido/demo-navegador/almacen.ts';
import { ErrorDatos, type Cambios, type CambioImportacion, type Carga, type Comercial, type Datos,
  type Destino, type Exportacion, type Lote, type Medio, type Proyecto, type ResultadoGuardar,
  type ResultadoImportacion, type Sesion, type Visita } from './tipos.ts';

export const USUARIO_NAVEGADOR = { correo: 'asesora@arenisca.demo', clave: 'brisas-demo' };
const SESION: Sesion = { token: 'demo-navegador', usuario: { id: 'demo-navegador', correo: USUARIO_NAVEGADOR.correo } };
const PROYECTO: Proyecto = { proyecto: semilla.proyecto, nombre: semilla.nombre, campos: semilla.campos };
const catalogo = new Map<string, Lote>();
for (const l of semilla.lotes) {
  const codigo = `${l.sector}-${l.manzana}-${l.lote}`;
  catalogo.set(codigo, { ...l, estado: l.estado as Lote['estado'], codigo, revision: 0 });
}
const codigos = [...catalogo.keys()].sort();

function comercial({ estado, area_m2, precio_contado, planes, nota }: Comercial): Comercial {
  return { estado, area_m2, precio_contado, planes, nota };
}

function normalizar(datos: Comercial): Comercial {
  return {
    ...datos,
    planes: [...datos.planes].sort((a, b) => a.meses - b.meses),
    nota: datos.nota?.trim() ? datos.nota.replace(/\r\n?/g, '\n') : null,
  };
}

const iguales = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function loteDe(estado: EstadoDemo, codigo: string): Lote {
  const original = catalogo.get(codigo);
  if (!original) throw new ErrorDatos('Ese lote no existe en el proyecto.');
  return estado.lotes[codigo] ?? original;
}

function cambiarLote(estado: EstadoDemo, lote: Lote, nuevo: Comercial): Lote {
  const vigente = { ...lote, ...nuevo, revision: ++estado.secuencia };
  estado.lotes[lote.codigo] = vigente;
  estado.revisionMapa = vigente.revision;
  return vigente;
}

export class DatosNavegador implements Datos {
  private almacen: AlmacenDemo;
  private sesion: Sesion | null = null;
  private pendientes = new Map<string, { imagen: Blob; reinicio: number }>();
  private urls = new UrlsFotos();

  constructor(almacen: AlmacenDemo = almacenDemo) { this.almacen = almacen; }

  private exigir(proyecto = PROYECTO.proyecto): void {
    if (!this.sesion) throw new ErrorDatos('Tu sesión venció. Vuelve a entrar.', '', 401);
    if (proyecto !== PROYECTO.proyecto) throw new ErrorDatos('No tienes acceso a este proyecto.', '', 403);
  }

  async entrar(correo: string, clave: string): Promise<Sesion> {
    if (correo.trim().toLowerCase() !== USUARIO_NAVEGADOR.correo || clave !== USUARIO_NAVEGADOR.clave) {
      throw new ErrorDatos('Correo o clave incorrectos.');
    }
    this.sesion = SESION;
    return SESION;
  }

  retomar(sesion: Sesion): void { this.sesion = sesion.token === SESION.token ? SESION : null; }
  async salir(): Promise<void> { this.sesion = null; this.pendientes.clear(); }

  async proyectos(): Promise<Proyecto[]> {
    this.exigir();
    return [PROYECTO];
  }

  async lotes(proyecto: string): Promise<Lote[]> {
    this.exigir(proyecto);
    const estado = await this.almacen.leer();
    return codigos.map(codigo => loteDe(estado, codigo));
  }

  async guardarLote(proyecto: string, codigo: string, revision: number, cambios: Cambios): Promise<ResultadoGuardar> {
    this.exigir(proyecto);
    return this.almacen.guardar(estado => {
      let lote = loteDe(estado, codigo);
      const conflicto = lote.revision !== revision;
      if (!conflicto) {
        const anterior = comercial(lote);
        const nuevo = normalizar(comercial({ ...anterior, ...cambios }));
        if (!iguales(anterior, nuevo)) lote = cambiarLote(estado, lote, nuevo);
      }
      return { conflicto, vigente: { ...comercial(lote), proyecto, codigo, revision: lote.revision } };
    });
  }

  async exportar(proyecto: string): Promise<Exportacion> {
    this.exigir(proyecto);
    return this.almacen.guardar(estado => {
      let ms = Date.now();
      let exportado_en = new Date(ms).toISOString();
      while (Object.hasOwn(estado.exportaciones, exportado_en)) exportado_en = new Date(++ms).toISOString();
      const filas = codigos.map((codigo, i) => {
        const lote = loteDe(estado, codigo);
        return { fila: i + 2, codigo, ...comercial(lote), revision_vista: lote.revision };
      });
      estado.exportaciones[exportado_en] = Object.fromEntries(filas.map(f => [f.codigo, f.revision_vista]));
      return { proyecto, exportado_en, filas };
    });
  }

  async importar(carga: Carga, soloRevisar: boolean, cambiosRevisados?: CambioImportacion[]): Promise<ResultadoImportacion> {
    this.exigir(carga.proyecto);
    const importar = (estado: EstadoDemo) => {
      const marca = carga.exportado_en && new Date(carga.exportado_en).toISOString();
      const base = marca ? estado.exportaciones[marca] : null;
      if (marca && !base) throw new ErrorDatos('La fecha del Excel no corresponde a una plantilla descargada en esta demo.');
      const cambios: CambioImportacion[] = [];
      for (const fila of carga.filas) {
        const lote = loteDe(estado, fila.codigo);
        const anterior = comercial(lote);
        // Igual que la base: conserva los plazos que no vienen en la plantilla.
        const planes = [...fila.planes, ...anterior.planes.filter(p => !fila.planes.some(q => q.meses === p.meses))];
        const nuevo = normalizar({ ...comercial(fila), planes });
        if (iguales(anterior, nuevo)) continue;
        const revisionBase = base ? base[fila.codigo] : 0;
        const conflicto = lote.revision !== revisionBase || (!!base && (fila.revision_vista ?? 0) !== revisionBase);
        cambios.push({ fila: fila.fila, codigo: fila.codigo, anterior, nuevo, conflicto });
      }
      if (cambiosRevisados && !iguales(cambiosRevisados, cambios)) {
        throw new ErrorDatos('La vista previa cambió. Vuelve a revisar el archivo.');
      }
      let importacion_id: number | null = null;
      if (!soloRevisar && cambios.length) {
        if (cambios.some(c => c.conflicto)) throw new ErrorDatos('Algunos lotes cambiaron. Descarga una nueva plantilla y vuelve a intentar.');
        importacion_id = ++estado.secuencia;
        for (const c of cambios) cambiarLote(estado, loteDe(estado, c.codigo), c.nuevo);
      }
      return { solo_revisar: soloRevisar, importacion_id, cambios };
    };
    return soloRevisar ? importar(await this.almacen.leer()) : this.almacen.guardar(importar);
  }

  async subirImagen(proyecto: string, archivo: string, imagen: Blob): Promise<string> {
    this.exigir(proyecto);
    if (imagen.type !== 'image/webp' || !imagen.size || imagen.size > 5 * 1024 * 1024) {
      throw new ErrorDatos('Elige una imagen WebP de hasta 5 MiB.');
    }
    const { reinicio } = await this.almacen.leer();
    // La vista pasa la referencia a registrarMedio de inmediato. La foto se guarda con su destino en una sola transacción.
    this.pendientes.set(archivo, { imagen, reinicio });
    return archivo;
  }

  private mostrarFoto({ imagen, ...medio }: FotoDemo): Medio {
    return { ...medio, url: this.urls.url({ ...medio, imagen }) };
  }

  async registrarMedio(proyecto: string, destino: Destino, clave: string | null, url: string, titulo: string, ancho: number, alto: number): Promise<Medio> {
    this.exigir(proyecto);
    const foto = this.pendientes.get(url);
    this.pendientes.delete(url);
    if (!foto) throw new ErrorDatos('Vuelve a elegir la imagen.');
    const guardada = await this.almacen.guardar(estado => {
      if (estado.reinicio !== foto.reinicio) throw new ErrorDatos('La demo se reinició. Vuelve a elegir la imagen.');
      if (destino === 'lote') loteDe(estado, clave ?? '');
      const id = ++estado.secuencia;
      const medio = { id, proyecto, destino, clave: destino === 'proyecto' ? null : clave, imagen: foto.imagen,
        titulo, ancho, alto, creado_en: new Date().toISOString() };
      estado.fotos.unshift(medio);
      estado.revisionMedios = id;
      return medio;
    });
    return this.mostrarFoto(guardada);
  }

  async quitarMedio(proyecto: string, id: number): Promise<boolean> {
    this.exigir(proyecto);
    let fotos: FotoDemo[] = [];
    const quitado = await this.almacen.guardar(estado => {
      fotos = estado.fotos.filter(f => f.id !== id);
      if (fotos.length === estado.fotos.length) return false;
      estado.fotos = fotos;
      estado.revisionMedios = ++estado.secuencia;
      return true;
    });
    this.urls.retirarAusentes(fotos);
    return quitado;
  }

  async medios(proyecto: string): Promise<Medio[]> {
    this.exigir(proyecto);
    const { fotos } = await this.almacen.leer();
    this.urls.retirarAusentes(fotos);
    return fotos.map(f => this.mostrarFoto(f));
  }

  async visitas(proyecto: string): Promise<Visita[]> {
    this.exigir(proyecto);
    const { visitas } = await this.almacen.leer();
    return visitas.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
  }

  async reiniciar(): Promise<void> {
    this.exigir();
    await this.almacen.guardar(estado => {
      Object.assign(estado, estadoInicial(), { secuencia: estado.secuencia, reinicio: estado.reinicio + 1 });
    });
    this.pendientes.clear();
    this.urls.retirarAusentes([]);
  }
}
