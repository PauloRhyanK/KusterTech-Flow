const SITUACAO: Record<string, { rotulo: string; cor: string }> = {
  confirmado: { rotulo: 'confirmada', cor: 'border-sucesso/40 text-sucesso' },
  proposta: { rotulo: 'proposta', cor: 'border-atencao/40 text-atencao' },
  em_revisao: { rotulo: 'em revisão', cor: 'border-atencao/40 text-atencao' },
  hipotese: { rotulo: 'hipótese', cor: 'border-atencao/40 text-atencao' },
  contestado: { rotulo: 'contestada', cor: 'border-erro/40 text-erro' },
  substituido: { rotulo: 'substituída', cor: 'border-border text-text-tertiary' },
  desatualizado: { rotulo: 'desatualizada', cor: 'border-border text-text-tertiary' },
  arquivado: { rotulo: 'arquivada', cor: 'border-border text-text-tertiary' },
  rejeitado: { rotulo: 'rejeitada', cor: 'border-border text-text-tertiary' },
  // fontes
  disponivel: { rotulo: 'disponível', cor: 'border-sucesso/40 text-sucesso' },
  aguardando_processamento: {
    rotulo: 'aguardando transcrição',
    cor: 'border-atencao/40 text-atencao',
  },
  removida: { rotulo: 'removida', cor: 'border-erro/40 text-erro' },
}

export function Selo({ situacao }: { situacao: string }) {
  const s = SITUACAO[situacao] ?? { rotulo: situacao, cor: 'border-border text-text-secondary' }
  return (
    <span className={`inline-block rounded-full border px-2 py-px text-[11px] ${s.cor}`}>
      {s.rotulo}
    </span>
  )
}
