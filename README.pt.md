# plano-vivo · demo

[Español](README.md) · [English](README.en.md) · [简体中文](README.zh.md) · **Português**

Mapa de lotes em tempo real para empreendimentos imobiliários. Esta **demonstração pública** apresenta a incorporadora **fictícia** “Verdal Inmobiliaria” e seu empreendimento “Ciudad Verdal”. O terreno desenhado, os preços e as pessoas são fictícios.

| Página inicial | Mapa e ficha | Maquete 3D | Painel de vendas |
|---|---|---|---|
| ![Página inicial no celular](docs/capturas/portada-movil.webp) | ![Ficha com simulador de parcelas](docs/capturas/cotizador-movil.webp) | ![Maquete 3D](docs/capturas/maqueta-movil.webp) | ![Prévia da importação de Excel](docs/capturas/panel-excel-vista-previa.webp) |

Mais capturas de celular e computador em resolução 2× estão em [`docs/capturas/`](docs/capturas/).

## Funcionalidades

- **Mapa de lotes** com situação em tempo real (disponível, reservado ou vendido), contagem por situação, filtros de preço, área, esquina e frente para o parque, busca por quadra e lote, pontos de interesse e etapas do empreendimento.
- **Ficha do lote** com desenho e dimensões, preço total e preço por m². O **simulador de parcelas** calcula a parcela mensal na hora ao ajustar a entrada e o prazo. **Compartilhar** gera um link direto para o lote.
- **Maquete 3D** no estilo de maquete de arquitetura: quadras e lotes em relevo, ruas com calçadas e canteiros centrais arborizados, parques cheios de árvores, praça, portaria, equipamentos, luz lateral com sombras, céu e colinas ao fundo, e um sobrevoo. É carregada sob demanda.
- **Entorno criado para a demo**, no mapa, na maquete 3D e na página inicial: o empreendimento fica na borda de uma cidade em crescimento, com bairros de casas, avenidas arborizadas, comércio, uma escola, parques e água com margens verdes, e as colinas ao fundo. Tudo gerado por código, sem imagens de satélite.
- **Agendamento de visita** pela ficha do lote.
- **Painel de vendas** com login, edição de situação e preço, importação de Excel com validação linha a linha e prévia, envio de imagens e consulta aos pedidos de visita. O mapa público reflete a alteração em segundos.

## Idiomas do site

O site público abre em espanhol. O seletor de idioma lembra sua escolha no navegador. Um link com `?lang=en`, `?lang=zh` ou `?lang=pt` tem prioridade. Cada idioma também tem seus próprios endereços para a página inicial e os lotes, como `/pt/` e `/pt/lote/S1-A-7/`. Os preços são exibidos em soles peruanos.

Para adicionar um idioma, copie `web/src/textos/idiomas/es.ts` para um arquivo com o código do idioma e traduza os textos. Informe o nome que será exibido no seletor e a configuração regional de `Intl`. O build encontra o arquivo automaticamente, e os testes comparam as chaves e os parâmetros com a referência em espanhol.

## Arquitetura

| Parte | Tecnologia |
|---|---|
| Site público | TypeScript, Vite e MapLibre GL, sem framework |
| Painel | TypeScript e Vite, com leitor e gravador de Excel próprios, sem dependências |
| Funções | Cloudflare Pages Functions (TypeScript) |
| Banco de dados | PostgreSQL (Supabase em produção), com segurança em nível de linha e função de gravação com controle de concorrência |
| Plantas | Conversor de SVG/DXF para GeoJSON com georreferenciamento (Python e Node) |
| Mapa-base e relevo | Gerados para a demonstração com dados do Copernicus DEM. [CREDITOS.md](CREDITOS.md) |

O visitante lê um JSON publicado por uma função de borda com `ETag` e respostas `304`. O site público não acessa o banco de dados diretamente.

## Rodar localmente

Use Node 24, Python 3.14 e Google Chrome (para medições e capturas).

```sh
npm ci
npm run demo            # Site em http://localhost:8080 · painel em /admin/ (login de teste: asesora@verdal.demo / verdal-demo)
npm test                # Executa todos os testes
npm run demo:medir      # Mede o tempo de uma alteração no painel até aparecer no mapa público (docs/medicion-actualizacion.md)
npm run demo:capturas   # Percorre o site e o painel e salva capturas em 2× em docs/capturas/
```

## Demo no Cloudflare Pages

`npm run build:pages` gera `dist/pages`. O painel de teste guarda as alterações, as fotos e os pedidos de visita no navegador de cada visitante. [Configuração e testes no Cloudflare Pages](docs/cloudflare-pages.md) (em espanhol).

## Medições

- **Do painel ao mapa público** (local). [docs/medicion-actualizacion.md](docs/medicion-actualizacion.md)
- **Primeiro carregamento em um celular com 4G.** [docs/medicion-carga.md](docs/medicion-carga.md)

## Estado atual

- Tudo acima funciona **localmente**, com PostgreSQL 17 embarcado e emuladores de Supabase e Pages.
- Em produção, no Supabase e no Cloudflare Pages, o painel e as funções usam outra URL e outras chaves. Ainda falta implementar o **publicador** que envia cada revisão do banco à borda e medir o tempo de atualização em produção. [borde/README.md](borde/README.md)

Créditos e licenças estão em [CREDITOS.md](CREDITOS.md).
