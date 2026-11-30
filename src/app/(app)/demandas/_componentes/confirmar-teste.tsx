'use client'

import { Button } from '@/components/ui/button'

/** Antes de marcar como funcionando: publicar o código não é o mesmo que funcionar. */
export function ConfirmarTeste({
  enviando,
  aoConfirmar,
  aoDesistir,
}: {
  enviando: boolean
  aoConfirmar: () => void
  aoDesistir: () => void
}) {
  return (
    <div role="group" aria-label="Confirmar o teste" className="basis-full space-y-2">
      <p className="text-sm font-[650] text-text-primary">Você abriu o sistema e usou a função?</p>
      <p className="text-[12.5px] text-text-secondary">
        Marque só se viu funcionando. Publicar o código não é o mesmo que funcionar.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={aoDesistir}>
          Ainda não testei
        </Button>
        <Button type="button" variant="outline" disabled={enviando} onClick={aoConfirmar}>
          Sim, testei e funciona
        </Button>
      </div>
    </div>
  )
}
