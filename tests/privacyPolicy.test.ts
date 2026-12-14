import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8")

describe("public privacy notice", () => {
  const policy = read("public/privacy.html")

  it.each([
    "Supabase",
    "Nominatim",
    "OpenStreetMap",
    "Google",
    "Firebase Cloud Messaging",
    "Vercel",
    "Unsplash",
  ])("documents the %s integration", (provider) => {
    expect(policy).toContain(provider)
  })

  it("documents public location, retention and account deletion limitations", () => {
    expect(policy).toContain("coordenadas exatas")
    expect(policy).toContain("Retenção e exclusão")
    expect(policy).toContain("exclusão completa de conta ainda não é automática")
  })

  it("describes the deletion request as registered in the app", () => {
    expect(policy).toContain(
      "O pedido é feito no aplicativo ZelaDF, no navegador ou no Android",
    )
    expect(policy).toContain("processada manualmente pelo responsável")
    expect(policy).toContain("Última atualização:</strong> 5 de dezembro de 2026")
  })

  it("does not repeat the platform formula within the same paragraph", () => {
    const occurrences =
      policy.match(/no aplicativo ZelaDF, no navegador ou no Android/g) ?? []
    // Once in section 6 (how to request) and once in section 7 (rights/contact).
    expect(occurrences).toHaveLength(2)
  })

  it("does not present registration as blocked by a launch validation", () => {
    expect(policy).not.toContain("ainda depende de validação operacional")
    expect(policy).not.toContain("antes do lançamento")
    expect(policy).toContain(
      "O pedido de exclusão já pode ser registrado no aplicativo ZelaDF, no navegador ou no Android",
    )
  })
})

describe("public account-deletion page", () => {
  const page = read("public/account-deletion.html")

  it("uses one consistent channel for the request", () => {
    expect(page).toContain(
      "Você pode iniciar o pedido no aplicativo ZelaDF, no navegador ou no Android.",
    )
    expect(page).toContain(
      "No navegador, não é preciso instalar o aplicativo Android.",
    )
    expect(page).not.toContain(
      "no aplicativo ZelaDF — no navegador, sem instalar o aplicativo Android, ou no Android",
    )
    expect(page).toContain("Registrar solicitação")
    expect(page).not.toContain("antes do lançamento")
  })

  it("presents the missing follow-up as a limitation, not a blocker", () => {
    expect(page).toContain(
      "isso limita o acompanhamento posterior, não o registro do pedido",
    )
    expect(page).toContain("O canal para quem perdeu acesso à conta ainda não foi definido")
  })
})

describe("public community terms", () => {
  const terms = read("public/terms.html")

  it("does not promise a support channel the privacy policy says is undefined", () => {
    expect(terms).not.toContain("e o canal de atendimento")
    expect(terms).toContain(
      "o responsável e o canal operacional de suporte e privacidade ainda não estão definidos",
    )
    expect(terms).toContain("não há e-mail operacional confirmado para atendimento")
    expect(terms).toContain("Versão de 13 de setembro de 2026")
  })

  it("points account deletion to the header button, like privacy and the deletion page", () => {
    expect(terms).toContain(
      "solicitar exclusão da conta pelo botão “Solicitar exclusão da conta” no cabeçalho",
    )
    expect(terms).not.toContain("solicitar exclusão da conta em Conta")
  })

  it("points unblocking to the profile panel, where blocked authors live", () => {
    expect(terms).toContain(
      "no Perfil, em “Autores bloqueados”, é possível desfazer os bloqueios",
    )
    expect(terms).not.toContain("em Conta é possível desfazer")
  })
})
