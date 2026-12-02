/**
 * @fileoverview Name the Brazilian public bodies behind the supplied data URLs.
 * @module mcp-server/tools/shared/source-credit
 */
import { z } from '@cyanheads/mcp-ts-core';

export const attribution = z.string().describe('Public bodies credited for the source records.');

export function sourceCredit(sources: readonly string[]): string {
  const origins = sources.map((source) => URL.parse(source)?.hostname);
  const names = [];
  if (origins.includes('dadosabertos.camara.leg.br')) names.push('Câmara dos Deputados');
  if (origins.some((host) => host === 'legis.senado.leg.br' || host === 'adm.senado.gov.br'))
    names.push('Senado Federal');
  return names.join(' · ');
}
