import { z } from 'zod'

export const PAPEIS_TECNICOS = {
  frontend: 'Frontend',
  backend: 'Backend',
  integracao: 'Integração',
  biblioteca: 'Biblioteca',
  outro: 'Outro',
} as const

export const fichaTecnicaSchema = z.object({
  papel: z
    .union([
      z.custom<PapelTecnico>((v) => typeof v === 'string' && Object.hasOwn(PAPEIS_TECNICOS, v)),
      z.literal(''),
    ])
    .transform((v) => v || null),
  ref: z
    .string()
    .trim()
    .max(160)
    .refine(
      (v) =>
        v === '' ||
        (/^[\p{L}\p{N}_./-]+$/u.test(v) &&
          !v.startsWith('-') &&
          !v.includes('..') &&
          v
            .split('/')
            .every(
              (parte) =>
                parte.length > 0 &&
                !parte.startsWith('.') &&
                !parte.endsWith('.') &&
                !parte.endsWith('.lock'),
            )),
      'Informe uma ref literal, como main ou release/v2.',
    )
    .transform((v) => v || null),
})

export type PapelTecnico = keyof typeof PAPEIS_TECNICOS
