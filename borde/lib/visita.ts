// Validación del formulario "Agendar visita". La base vuelve a comprobar todo (agendar_visita).
import { SLUG } from './http.ts';
import type { Visita } from './tipos.ts';

export type ErrorCampo = { campo: string; mensaje: string };

const CODIGO_LOTE = /^[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+$/;
const CORREO = /^[a-z0-9_%+'-]+(?:\.[a-z0-9_%+'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;
const TELEFONO = /^\+?[0-9 ()-]{7,20}$/;

/** Fecha de hoy en Lima (UTC-5, sin horario de verano), como AAAA-MM-DD. */
export function hoyEnLima(ahora = Date.now()): string {
  return new Date(ahora - 5 * 3600_000).toISOString().slice(0, 10);
}

function fechaValida(texto: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const fecha = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === texto;
}

function sumarDias(texto: string, dias: number): string {
  return new Date(Date.parse(`${texto}T00:00:00Z`) + dias * 86400_000).toISOString().slice(0, 10);
}

function textoDe(valor: unknown): string | null {
  return typeof valor === 'string' ? valor.trim() : null;
}

export function validarVisita(entrada: unknown, ahora = Date.now()): { visita: Visita } | { errores: ErrorCampo[] } {
  const errores: ErrorCampo[] = [];
  if (typeof entrada !== 'object' || entrada === null || Array.isArray(entrada)) {
    return { errores: [{ campo: '', mensaje: 'Envía un objeto JSON.' }] };
  }
  const datos = entrada as Record<string, unknown>;

  const proyecto = textoDe(datos.proyecto) ?? '';
  if (!SLUG.test(proyecto) || proyecto.length > 64) errores.push({ campo: 'proyecto', mensaje: 'Proyecto inválido.' });

  let lote: string | null = null;
  if (datos.lote !== undefined && datos.lote !== null && datos.lote !== '') {
    lote = textoDe(datos.lote);
    if (lote === null || !CODIGO_LOTE.test(lote) || lote.length > 40) {
      errores.push({ campo: 'lote', mensaje: 'El código de lote no es válido (ejemplo: S1-A-7).' });
    }
  }

  const nombre = textoDe(datos.nombre) ?? '';
  if ([...nombre].length < 2 || [...nombre].length > 120) errores.push({ campo: 'nombre', mensaje: 'Escribe tu nombre (2 a 120 caracteres).' });

  const contacto = textoDe(datos.contacto) ?? '';
  const digitos = contacto.replace(/\D/g, '').length;
  if (contacto.length > 160 || !((CORREO.test(contacto) && contacto.indexOf('@') <= 64) || (TELEFONO.test(contacto) && digitos >= 7 && digitos <= 15))) {
    errores.push({ campo: 'contacto', mensaje: 'Escribe un correo o un teléfono para confirmarte la visita.' });
  }

  const fecha = textoDe(datos.fecha) ?? '';
  const hoy = hoyEnLima(ahora);
  if (!fechaValida(fecha)) {
    errores.push({ campo: 'fecha', mensaje: 'Elige una fecha (AAAA-MM-DD).' });
  } else if (fecha < hoy || fecha > sumarDias(hoy, 365)) {
    errores.push({ campo: 'fecha', mensaje: 'Elige una fecha desde hoy y dentro del próximo año.' });
  }

  let mensaje = '';
  if (datos.mensaje !== undefined && datos.mensaje !== null) {
    const texto = textoDe(datos.mensaje);
    if (texto === null || [...texto].length > 1000) errores.push({ campo: 'mensaje', mensaje: 'El mensaje puede tener hasta 1000 caracteres.' });
    else mensaje = texto;
  }

  if (errores.length) return { errores };
  return { visita: { proyecto, lote, nombre, contacto, fecha, mensaje } };
}
