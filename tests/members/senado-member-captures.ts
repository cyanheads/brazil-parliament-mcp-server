/** Senado member responses captured from the official API, trimmed to the fields the server reads. */

const metadata = (dataset: string, version: string) => ({
  noNamespaceSchemaLocation: `https://legis.senado.leg.br/dadosabertos/dados/${dataset}v${version}.xsd`,
  Metadados: { Versao: '07/12/2026 12:06:34', VersaoServico: version },
});

/** `/senador/5732`. */
export const pachecoDetail = {
  DetalheParlamentar: {
    ...metadata('DetalheParlamentar', '6'),
    Parlamentar: {
      IdentificacaoParlamentar: {
        CodigoParlamentar: '5732',
        NomeParlamentar: 'Rodrigo Pacheco',
        NomeCompletoParlamentar: 'Rodrigo Otavio Soares Pacheco',
        SexoParlamentar: 'Masculino',
        EmailParlamentar: 'sen.rodrigopacheco@senado.leg.br',
      },
      DadosBasicosParlamentar: { DataNascimento: '1976-11-03' },
    },
  },
};

/** `/senador/825`. */
export const paimDetail = {
  DetalheParlamentar: {
    ...metadata('DetalheParlamentar', '6'),
    Parlamentar: {
      IdentificacaoParlamentar: {
        CodigoParlamentar: '825',
        NomeParlamentar: 'Paulo Paim',
        NomeCompletoParlamentar: 'Paulo Renato Paim',
        SexoParlamentar: 'Masculino',
        EmailParlamentar: 'sen.paulopaim@senado.leg.br',
        SiglaPartidoParlamentar: 'PT',
        UfParlamentar: 'RS',
      },
      DadosBasicosParlamentar: { DataNascimento: '1950-03-15' },
    },
  },
};

/** `/senador/5732/mandatos`. */
export const pachecoMandates = {
  MandatoParlamentar: {
    ...metadata('MandatoParlamentar', '5'),
    Parlamentar: {
      Codigo: '5732',
      Nome: 'Rodrigo Pacheco',
      Mandatos: {
        Mandato: [
          {
            CodigoMandato: '562',
            UfParlamentar: 'MG',
            PrimeiraLegislaturaDoMandato: {
              NumeroLegislatura: '56',
              DataInicio: '2019-02-01',
              DataFim: '2023-01-31',
            },
            SegundaLegislaturaDoMandato: {
              NumeroLegislatura: '57',
              DataInicio: '2023-02-01',
              DataFim: '2027-01-31',
            },
            DescricaoParticipacao: 'Titular',
            Exercicios: {
              Exercicio: [
                { CodigoExercicio: '2931', DataInicio: '2019-02-01', DataFim: '2026-09-30' },
              ],
            },
          },
        ],
      },
    },
  },
};

/** `/senador/5732/historicoAcademico`: a senator the Senado lists without courses. */
export const pachecoAcademic = {
  HistoricoAcademicoParlamentar: {
    ...metadata('HistoricoAcademicoParlamentar', '1'),
    Parlamentar: { Codigo: '5732', Nome: 'Rodrigo Pacheco' },
  },
};

/** `/senador/825/historicoAcademico`: a senator the Senado lists with two courses. */
export const paimAcademic = {
  HistoricoAcademicoParlamentar: {
    ...metadata('HistoricoAcademicoParlamentar', '1'),
    Parlamentar: {
      Codigo: '825',
      Nome: 'Paulo Paim',
      HistoricoAcademico: {
        Curso: [
          {
            NomeCurso: 'Ginásio',
            GrauInstrucao: 'Ginásio',
            Estabelecimento: 'Ginásio Sta. Catarina',
            Local: 'Caxias do Sul',
          },
          {
            NomeCurso: 'Metalurgia',
            Estabelecimento: 'Serviço Nacional de Aprendizado Industrial (SENAI)',
          },
        ],
      },
    },
  },
};

/** `/senador/99999999`: how the Senado answers an ID it has never issued. */
export const unknownSenatorDetail = {
  DetalheParlamentar: metadata('DetalheParlamentar', '6'),
};
