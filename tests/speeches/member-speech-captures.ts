/** Member speech-list responses captured from the official APIs, trimmed to the fields the server reads. */

const senadoMetadata = {
  noNamespaceSchemaLocation:
    'https://legis.senado.leg.br/dadosabertos/dados/DiscursosParlamentarv5.xsd',
  Metadados: { Versao: '07/12/2026 12:06:34', VersaoServico: '5' },
};

/** `/senador/99999999/discursos?dataInicio=20250101&dataFim=20250131`: an ID the Senado never issued. */
export const unknownSenatorSpeeches = {
  DiscursosParlamentar: {
    ...senadoMetadata,
    Parlamentar: {
      Pronunciamentos: null,
      UrlGlossario: 'http://legis.senado.leg.br/dadosabertos/senador/',
    },
  },
};

/** `/senador/5918/discursos?dataInicio=20250101&dataFim=20250131`: a real senator with no speeches. */
export const silentSenatorSpeeches = {
  DiscursosParlamentar: {
    ...senadoMetadata,
    Parlamentar: {
      IdentificacaoParlamentar: {
        CodigoParlamentar: '5918',
        NomeParlamentar: 'Adilson Gomes',
        NomeCompletoParlamentar: 'Adilson Gomes Silva',
        SexoParlamentar: 'Masculino',
      },
      Pronunciamentos: null,
      UrlGlossario: 'http://legis.senado.leg.br/dadosabertos/senador/',
    },
  },
};

/** `/deputados/99999999/discursos`: HTTP 404 body for an ID the Câmara never issued. */
export const unknownDeputyBody = {
  status: 404,
  title: 'Recurso não encontrado',
  detail: 'A URL passada se refere a um recurso que não existe no sistema.',
  code: 6,
};
