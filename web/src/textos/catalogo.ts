import es from "./idiomas/es.ts";

export type Clave = keyof typeof es.textos;
export type Catalogo = typeof es;
type Campos = Record<string, string | number>;

export let catalogoActual = es;
export let idioma = "es";

export function usarIdioma(id: string, catalogo: Catalogo): void {
  idioma = id;
  catalogoActual = catalogo;
}

export function locale(): string {
  return catalogoActual.locale;
}

export function localeSocial(etiqueta: string): string {
  const { language, region } = new Intl.Locale(etiqueta).maximize();
  return `${language}_${region}`;
}

export function resolverIdioma(url: URL, guardado: string | null, registrado: (id: string) => boolean) {
  const pedido = url.searchParams.get("lang")?.toLowerCase();
  const ruta = url.pathname.split("/")[1] ?? "";
  const explicito = pedido && registrado(pedido) ? pedido : registrado(ruta) ? ruta : null;
  return { elegido: explicito ?? (guardado && registrado(guardado) ? guardado : "es"), explicito };
}

export function traducir(catalogo: Catalogo, clave: Clave, campos: Campos = {}): string {
  return catalogo.textos[clave].replace(/\{(\w+)\}/g, (marca, campo: string) => String(campos[campo] ?? marca));
}

export function t(clave: Clave, campos?: Campos): string {
  return traducir(catalogoActual, clave, campos);
}

export function contar(n: number, uno: Clave, otros: Clave): string {
  const formato = new Intl.NumberFormat(locale());
  const singular = n === 1 && new Intl.PluralRules(locale()).select(n) === "one";
  return t(singular ? uno : otros, { n: formato.format(n) });
}

const estados = {
  disponible: ["estadoDisponible", "estadosDisponible"],
  separado: ["estadoSeparado", "estadosSeparado"],
  vendido: ["estadoVendido", "estadosVendido"],
} as const;

export function estadoLote(estado: keyof typeof estados, plural = false): string {
  return t(estados[estado][plural ? 1 : 0]);
}

const lugares: Record<string, Clave | undefined> = {
  portico: "lugarPortico", plaza: "lugarPlaza", "parque-los-ficus": "lugarFicus",
  "parque-las-jacarandas": "lugarJacarandas", club: "lugarClub", mirador: "lugarMirador",
};

export function descripcionLugar(id: string, texto?: string): string {
  const clave = lugares[id];
  return clave ? t(clave) : texto ?? "";
}

export function tituloFoto(url: string, titulo?: string): string {
  const foto = url.match(/^\/media\/galeria\/([1-6])\.webp$/)?.[1];
  return foto ? t("pieFoto", { titulo: t(`galeria${foto}` as Clave), leyenda: t("leyendaRender") }) : titulo ?? "";
}

export function rutaInicio(id: string): string {
  return id === "es" ? "/" : `/${id}/`;
}
