/**
 * @fileoverview Trimmed upstream records for bill stage-list and Senado label contracts. Field
 * values are verbatim from the official APIs; only fields the server reads are kept.
 * @module tests/bills/stage-fixtures
 */

/** Repeat a published row the way the source lists it more than once. */
export function repeated<T>(row: T, times: number): T[] {
  return Array.from({ length: times }, () => structuredClone(row));
}

/** Senado /processo/8441243 (PL 2338/2023) `apensadoA`, all six published rows in source order. */
export const pl2338Attachments = [
  ['2024-06-26', '2024-12-10'],
  ['2024-02-21', '2024-06-26'],
  ['2024-02-21', '2024-06-26'],
  ['2024-02-21', '2024-06-26'],
  ['2024-02-21', '2024-06-26'],
  ['2023-08-16', '2024-02-21'],
].map(([dataApensamento, dataDesapensamento]) => ({
  id: 8147067,
  identificacao: 'PL 21/2020',
  tramitando: 'Não',
  tipoApensamento: 'Tramitação conjunta',
  dataApensamento,
  dataDesapensamento,
}));

const plenary = { sigla: 'PLEN', nome: 'Plenário do Senado Federal' };

/** Senado /processo/8441243 informes 2134832 (×1), 2153948 (×6) and 2220936 (×8). */
export const pl2338Informes = [
  {
    id: 2134832,
    data: '2023-05-03 19:16:49',
    colegiado: plenary,
    descricao: 'Autuado o Projeto de Lei nº 2338/2023. O projeto vai à publicação.',
    siglaSituacaoIniciada: 'AGDESP',
  },
  ...repeated(
    {
      id: 2153948,
      data: '2023-08-16 12:36:56',
      colegiado: plenary,
      descricao:
        'A Presidência determina, nos termos do art. 48, §1º, do Regimento Interno, e em atendimento ao Requerimento nº 671, de 2023, a tramitação conjunta dos Projetos de Lei nºs 5.051 e 5.691, de 2019; 21, de 2020; 872, de 2021; e 2.338 e 3.592, de 2023. \r\nAs matérias passam a tramitar em conjunto e vão ao exame da Comissão Temporária sobre Inteligência Artificial no Brasil. \r\nFica prejudicado o Requerimento nº  2.282, de 2021.',
      siglaSituacaoIniciada: 'MATDESP',
    },
    6,
  ),
  ...repeated(
    {
      id: 2220936,
      data: '2024-12-05 12:35:42',
      colegiado: plenary,
      descricao:
        'Incluído em Ordem do Dia da Sessão Deliberativa Extraordinária de 5/12/2024.\r\n(Pendente de deliberação dos Requerimentos nºs 13 e 14, de 2024, de urgência para a matéria, de iniciativa da Comissão Temporária sobre Inteligência Artificial no Brasil)',
      siglaSituacaoIniciada: 'INCLOD',
    },
    8,
  ),
];

/** Câmara /proposicoes/2487262/relacionadas rows that the source lists more than once. */
export const req5785 = {
  id: 2596302,
  uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/2596302',
  siglaTipo: 'REQ',
  codTipo: '304',
  numero: '5785',
  ano: '2025',
  ementa:
    'Requer a apensação, para tramitação conjunta, do Projeto de Lei nº 6.237/2025 e do Projeto de Lei nº 2.338/2023.',
  dataApresentacao: '2025-12-11T18:05',
};
export const req2999 = {
  id: 2626188,
  uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/2626188',
  siglaTipo: 'REQ',
  codTipo: '304',
  numero: '2999',
  ano: '2026',
  ementa:
    'Requer o apensamento dos Projetos de Lei 6707/2025, 6706/2025, 7134/2025, 1523/2026, 1542/2026 e 904/2026 ao Projeto de Lei nº 2338/2023.',
  dataApresentacao: '2026-05-20T10:53',
};

/** Câmara /proposicoes?siglaTipo=PEC&numero=472&ano=1997 row: the Câmara number of PEC 1B/1995. */
export const pec472 = {
  id: 14784,
  uri: 'https://dadosabertos.camara.leg.br/api/v2/proposicoes/14784',
  siglaTipo: 'PEC',
  codTipo: 136,
  numero: 472,
  ano: 1997,
  ementa:
    'Altera dispositivos dos arts. 48, 62 e 84 da Constituição Federal, e dá outras providências.',
  dataApresentacao: '1997-05-15T00:00',
};

/** Câmara /proposicoes/14784 status fields. */
export const pec472Status = {
  dataHora: '2001-09-11T00:00',
  codSituacao: 1140,
  descricaoSituacao: 'Transformado em Norma Jurídica',
  descricaoTramitacao: 'Transformação em Norma Jurídica',
  apreciacao: 'Proposição Sujeita à Apreciação do Plenário',
  regime: 'Especial (Art. 202 c/c 191, I, RICD)',
};

/** Senado /processo list rows whose `identificacao` is not a TYPE NUMBER/YEAR citation. */
export const nonStandardRows = {
  suffixed: {
    casaIdentificadora: 'SF',
    codigoMateria: 135142,
    dataApresentacao: '2019-02-11',
    dataSituacaoAtual: '2019-04-04',
    ementa:
      'Homenagens de pesar pelo falecimento do jornalista Ricardo Boechat e do piloto Ronaldo Quattrucci.',
    id: 7715241,
    identificacao: 'RQS 11A/2019',
    situacaoAtual: 'TRAMITAÇÃO ENCERRADA',
    tramitando: 'Não',
  },
  staged: {
    casaIdentificadora: 'SF',
    codigoMateria: 47830,
    dataApresentacao: '1995-08-01',
    dataSituacaoAtual: '2001-09-27',
    id: 1421992,
    identificacao: 'PEC 1B/1995 (fase 3)',
    objetivo: 'Revisora',
    situacaoAtual: 'TRANSFORMADA EM NORMA JURÍDICA',
    tramitando: 'Não',
  },
  unnumbered: {
    casaIdentificadora: 'SF',
    codigoMateria: 45928,
    dataApresentacao: '2000-11-23',
    dataSituacaoAtual: '2005-06-15',
    id: 1832696,
    identificacao: 'RQS S/NRO/2000',
    situacaoAtual: 'ARQUIVADA',
    tramitando: 'Não',
  },
  dotted: {
    casaIdentificadora: 'SF',
    codigoMateria: 2098,
    dataApresentacao: '1990-05-02',
    dataSituacaoAtual: '1990-12-17',
    id: 2901757,
    identificacao: 'AV. 134/1990',
    situacaoAtual: 'ARQUIVADA AO FINAL DA LEGISLATURA',
    tramitando: 'Não',
  },
} as const;

/** Senado /processo/{id} detail fields for the non-standard rows (sigla, numero, ano, relations). */
export const nonStandardDetails = {
  suffixed: {
    ...nonStandardRows.suffixed,
    sigla: 'RQS',
    numero: '11A',
    ano: 2019,
    processosRelacionados: [
      {
        idOutroProcesso: 7715241,
        tipoRelacao: 'REFERENCIA',
        sigla: 'RQS',
        numero: '11A',
        ano: 2019,
        tramitando: 'Não',
        casaIdentificadora: 'SF',
      },
    ],
    deliberacao: {
      data: '2019-02-11',
      siglaTipo: 'ENCAMINHADO_PRESIDENCIA',
      tipoDeliberacao: 'Encaminhada pela Presidência',
    },
  },
  staged: {
    ...nonStandardRows.staged,
    sigla: 'PEC',
    numero: '1B',
    ano: 1995,
    identificacaoProcessoInicial: 'PEC 1/1995',
    siglaCasaIniciadora: 'SF',
    outrosNumeros: [
      {
        idOutroProcesso: 3080599,
        sigla: 'PEC',
        numero: '0001A',
        ano: 1995,
        externaAoCongresso: 'Não',
        casaIdentificadora: 'SF',
      },
      {
        idOutroProcesso: 7960347,
        sigla: 'PEC',
        numero: '00472',
        ano: 1997,
        externaAoCongresso: 'Não',
        casaIdentificadora: 'CD',
      },
    ],
  },
  unnumbered: {
    ...nonStandardRows.unnumbered,
    sigla: 'RQS',
    numero: 'S/NRO',
    ano: 2000,
    processosRelacionados: [
      {
        idOutroProcesso: 1832696,
        tipoRelacao: 'REFERENCIA',
        sigla: 'RQS',
        numero: 'S/NRO',
        ano: 2000,
        tramitando: 'Não',
        casaIdentificadora: 'SF',
      },
    ],
  },
  dotted: { ...nonStandardRows.dotted, sigla: 'AV.', numero: '134', ano: 1990 },
} as const;
