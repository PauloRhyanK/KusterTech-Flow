import { NextResponse } from 'next/server'
import { recusaEmConsulta } from './modo-consulta'

/** Primeira linha de toda rota que grava, ou que serve à Fábrica, fora do que o modo consulta libera (D101). */
export function recusaDeRotaEmConsulta(): NextResponse<{ erro: string }> | null {
  const recusa = recusaEmConsulta()
  return recusa ? NextResponse.json(recusa, { status: 403 }) : null
}
