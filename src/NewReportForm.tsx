import { useEffect, useRef, useState } from "react"
import { CATEGORIES, type CategoryId, type Report } from "./data"
import { reverseGeocode } from "./lib/geocoding"
import { PRIVACY_POLICY_URL } from "./lib/privacy"
import {
  acceptCommunityTerms,
  COMMUNITY_TERMS_URL,
} from "./lib/communitySafety"
import {
  PHOTO_ACCEPT,
  REPORT_LIMITS,
  validatePhoto,
  validateReport,
} from "./lib/reportValidation"

const CATEGORY_LIST = Object.values(CATEGORIES)

type SubmitData = Omit<Report, "id" | "createdAt" | "confirmations" | "status"> & {
  photoFile: File | null
  idempotencyKey: string
}

export function NewReportForm({
  coords,
  onCancel,
  onSubmit,
}: {
  coords: {
    lat: number
    lng: number
  }
  onCancel: () => void
  onSubmit: (data: SubmitData) => Promise<void>
}) {
  const [category, setCategory] = useState<CategoryId | null>(null)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [ra, setRa] = useState("")
  const [address, setAddress] = useState("")
  const [photo, setPhoto] = useState<string | null>(null)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [geocoding, setGeocoding] = useState(false)
  const [pendingSuggestion, setPendingSuggestion] = useState<{
    ra: string
    address: string
  } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [publicationAcknowledged, setPublicationAcknowledged] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const previewUrlRef = useRef<string | null>(null)
  const locationEditRevision = useRef(0)
  const submissionRef = useRef<{ fingerprint: string; key: string } | null>(null)

  const c = category ? CATEGORIES[category] : null
  // Campos que ainda faltam para publicar, com os mesmos limites mínimos
  // usados por validateReport — o botão nunca fica travado sem explicação.
  const missingFields = (): string[] => {
    const missing: string[] = []
    if (!category) missing.push("tipo de problema")
    const titleLength = title.trim().length
    if (titleLength === 0) missing.push("título")
    else if (titleLength < REPORT_LIMITS.titleMin)
      missing.push(`título (mínimo ${REPORT_LIMITS.titleMin} caracteres)`)
    const raLength = ra.trim().length
    if (raLength === 0) missing.push("região administrativa")
    else if (raLength < REPORT_LIMITS.raMin)
      missing.push(
        `região administrativa (mínimo ${REPORT_LIMITS.raMin} caracteres)`,
      )
    const addressLength = address.trim().length
    if (addressLength === 0) missing.push("endereço")
    else if (addressLength < REPORT_LIMITS.addressMin)
      missing.push(`endereço (mínimo ${REPORT_LIMITS.addressMin} caracteres)`)
    if (!publicationAcknowledged) missing.push("aceite das regras")
    return missing
  }
  const missing = missingFields()

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    },
    [],
  )

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      const photoError = validatePhoto(file)
      if (photoError) {
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
        setError(photoError)
        setPhoto(null)
        setPhotoFile(null)
        e.target.value = ""
        return
      }
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      const previewUrl = URL.createObjectURL(file)
      previewUrlRef.current = previewUrl
      setPhoto(previewUrl)
      setPhotoFile(file)
      setError(null)
    }
  }

  const handleGeocode = async () => {
    setGeocoding(true)
    setError(null)
    setPendingSuggestion(null)
    const requestRevision = locationEditRevision.current
    const result = await reverseGeocode(coords.lat, coords.lng)
    setGeocoding(false)
    if (requestRevision !== locationEditRevision.current) return
    if (!result.ra && !result.address) {
      setError(
        "Não foi possível sugerir o endereço. Preencha os campos manualmente.",
      )
      return
    }
    // Não sobrescreve em silêncio o que o usuário já digitou: se a
    // sugestão diverge de um campo preenchido, pede confirmação.
    const raDiffers =
      ra.trim() !== "" && result.ra !== "" && result.ra !== ra.trim()
    const addressDiffers =
      address.trim() !== "" &&
      result.address !== "" &&
      result.address !== address.trim()
    if (raDiffers || addressDiffers) {
      setPendingSuggestion({ ra: result.ra, address: result.address })
      return
    }
    if (result.ra) setRa(result.ra)
    if (result.address) setAddress(result.address)
    if (!result.ra || !result.address) {
      setError(
        "Não foi possível sugerir o endereço. Preencha os campos manualmente.",
      )
    }
  }

  const applySuggestion = () => {
    if (!pendingSuggestion) return
    if (pendingSuggestion.ra) setRa(pendingSuggestion.ra)
    if (pendingSuggestion.address) setAddress(pendingSuggestion.address)
    setPendingSuggestion(null)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    const errors = validateReport({
      category,
      title,
      description,
      ra,
      address,
      lat: coords.lat,
      lng: coords.lng,
      photoFile,
    })
    if (errors.length > 0) {
      setError(errors[0])
      return
    }
    // validateReport já rejeita categoria nula, mas o TypeScript não
    // estreita o tipo a partir disso — garante aqui antes de enviar.
    if (!category) {
      setError("Selecione uma categoria válida.")
      return
    }
    if (!publicationAcknowledged) {
      setError(
        "Confirme que leu a Política de Privacidade e aceita as Regras da comunidade para publicar.",
      )
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      await acceptCommunityTerms()
      const fingerprint = JSON.stringify([
        category, title.trim(), description.trim(), ra.trim(), address.trim(),
        coords.lat, coords.lng, photoFile?.name, photoFile?.size,
        photoFile?.type, photoFile?.lastModified,
      ])
      if (submissionRef.current?.fingerprint !== fingerprint) {
        submissionRef.current = { fingerprint, key: crypto.randomUUID() }
      }
      await onSubmit({
        category,
        title: title.trim(),
        description: description.trim() || "Sem descrição adicional.",
        ra: ra.trim(),
        address: address.trim(),
        lat: coords.lat,
        lng: coords.lng,
        photo: photo ?? "",
        photoFile,
        idempotencyKey: submissionRef.current.key,
      })
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Não foi possível publicar o aviso. Tente novamente.",
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
      <form
        onSubmit={submit}
        className="animate-drop scroll-thin max-h-full w-full max-w-md overflow-y-auto border border-line bg-paper shadow-2xl"
      >
        {/* Cabeçalho fixo: o ✕ continua alcançável com o formulário
            rolado em janela baixa. Sem Escape aqui: fechar descartaria
            o aviso em edição (o fundo também não fecha). */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-paper px-5 py-3">
          <div>
            <h2 className="font-display text-lg font-bold">Novo aviso</h2>
            <p className="font-mono text-[10px] uppercase tracking-wider text-ash">
              {coords.lat.toFixed(4)}, {coords.lng.toFixed(4)}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="grid h-8 w-8 place-items-center text-ash transition-colors hover:text-ink"
            aria-label="Cancelar"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <Label>Tipo de problema</Label>
            <div className="grid grid-cols-2 gap-1.5">
              {CATEGORY_LIST.map((cat) => {
                const on = category === cat.id
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setCategory(cat.id)}
                    style={
                      on
                        ? {
                            borderColor: cat.color,
                            background: cat.color + "18",
                          }
                        : undefined
                    }
                    className={`flex items-center gap-2 border px-2.5 py-2 text-left text-xs transition-colors ${
                      on ? "text-ink" : "border-line text-ash hover:border-ink"
                    }`}
                  >
                    <span className="text-base">{cat.emoji}</span>
                    {cat.label}
                  </button>
                )
              })}
            </div>
          </div>

          {c ? (
            <div className="border-l-2 border-cerrado bg-cerrado/[0.06] px-3 py-2">
              <p className="font-mono text-[10px] uppercase tracking-wider text-cerrado">
                Contato sugerido: {c.orgaoSigla}
              </p>
              <p className="text-xs text-ash">{c.orgao}</p>
            </div>
          ) : (
            <div className="border-l-2 border-cerrado bg-cerrado/[0.06] px-3 py-2">
              <p className="text-xs text-ash">
                Escolha o tipo de problema para ver o órgão responsável.
              </p>
            </div>
          )}

          <div className="border border-line bg-concrete/40 px-3 py-2.5">
            <p className="text-xs leading-relaxed text-ash">
              O preenchimento automático envia as coordenadas selecionadas ao
              Nominatim. Você também pode preencher o endereço manualmente.
            </p>
            <button
              type="button"
              onClick={handleGeocode}
              disabled={geocoding}
              className="mt-2 border border-cerrado px-3 py-1.5 font-display text-xs font-semibold text-cerrado transition-colors hover:bg-cerrado hover:text-paper disabled:opacity-50"
            >
              {geocoding ? "Consultando…" : "Sugerir endereço"}
            </button>
          </div>

          <Field label="Título" required>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              minLength={REPORT_LIMITS.titleMin}
              maxLength={REPORT_LIMITS.titleMax}
              placeholder="Ex.: Buraco fundo na faixa da direita"
              className={inputCls}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Região adm." required>
              <div className="relative">
                <input
                  value={ra}
                  onChange={(e) => {
                    locationEditRevision.current++
                    setRa(e.target.value)
                    setPendingSuggestion(null)
                  }}
                  minLength={REPORT_LIMITS.raMin}
                  maxLength={REPORT_LIMITS.raMax}
                  placeholder={geocoding ? "Detectando…" : "Ex.: Asa Sul"}
                  className={inputCls}
                />
                {geocoding && (
                  <span className="absolute right-2 top-1/2 -translate-y-1/2">
                    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border border-cerrado border-t-transparent" />
                  </span>
                )}
              </div>
            </Field>
            <Field label="Endereço" required>
              <div className="relative">
                <input
                  value={address}
                  onChange={(e) => {
                    locationEditRevision.current++
                    setAddress(e.target.value)
                    setPendingSuggestion(null)
                  }}
                  minLength={REPORT_LIMITS.addressMin}
                  maxLength={REPORT_LIMITS.addressMax}
                  placeholder={geocoding ? "Detectando…" : "Ex.: SQS 510"}
                  className={inputCls}
                />
                {geocoding && (
                  <span className="absolute right-2 top-1/2 -translate-y-1/2">
                    <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border border-cerrado border-t-transparent" />
                  </span>
                )}
              </div>
            </Field>
          </div>

          {pendingSuggestion && (
            <div className="border border-cerrado bg-cerrado/[0.06] px-3 py-2.5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-cerrado">
                Sugestão diferente do que você digitou
              </p>
              {ra.trim() !== "" &&
                pendingSuggestion.ra !== "" &&
                pendingSuggestion.ra !== ra.trim() && (
                  <p className="mt-1.5 text-xs leading-relaxed text-ink">
                    Região adm. atual: {ra.trim()}
                    <br />
                    Sugerida: {pendingSuggestion.ra}
                  </p>
                )}
              {address.trim() !== "" &&
                pendingSuggestion.address !== "" &&
                pendingSuggestion.address !== address.trim() && (
                  <p className="mt-1.5 text-xs leading-relaxed text-ink">
                    Endereço atual: {address.trim()}
                    <br />
                    Sugerido: {pendingSuggestion.address}
                  </p>
                )}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={applySuggestion}
                  className="flex-1 border border-cerrado bg-cerrado px-3 py-1.5 font-display text-xs font-semibold text-paper transition-colors hover:opacity-90"
                >
                  Usar sugestão
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSuggestion(null)}
                  className="flex-1 border border-line px-3 py-1.5 font-display text-xs font-semibold text-ink transition-colors hover:border-ink"
                >
                  Manter o meu
                </button>
              </div>
            </div>
          )}

          {geocoding && (
            <p role="status" className="text-center text-[11px] text-cerrado">
              Consultando endereço no Nominatim…
            </p>
          )}

          <Field label="Descrição">
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={REPORT_LIMITS.descriptionMax}
              rows={3}
              placeholder="Ex.: Buraco fundo há duas semanas; carros desviam pela contramão."
              className={`${inputCls} resize-none`}
            />
          </Field>

          <div>
            <Label>Foto</Label>
            <input
              ref={fileRef}
              type="file"
              accept={PHOTO_ACCEPT}
              onChange={handleFile}
              hidden
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFile}
              hidden
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex w-full items-center gap-3 border border-dashed border-line px-3 py-2.5 text-left text-sm text-ash transition-colors hover:border-ink hover:text-ink"
            >
              {photo ? (
                <img
                  src={photo}
                  alt="Prévia"
                  className="h-12 w-12 object-cover"
                />
              ) : (
                <span className="grid h-12 w-12 place-items-center bg-concrete text-lg">
                  📷
                </span>
              )}
              {photo ? "Trocar foto do álbum" : "Escolher foto do álbum"}
            </button>
            <button
              type="button"
              onClick={() => cameraRef.current?.click()}
              className="mt-2 min-h-11 w-full border border-line px-3 py-2 text-sm text-ink transition-colors hover:bg-concrete"
            >
              Tirar foto
            </button>
            <p className="mt-1 text-[11px] text-ash">
              JPEG, PNG ou WebP, até 5 MB. Evite rostos, placas e outros dados
              pessoais.
            </p>
          </div>

          <label className="flex items-start gap-2 border border-line bg-concrete/40 px-3 py-2.5 text-xs leading-relaxed text-ash">
            <input
              type="checkbox"
              checked={publicationAcknowledged}
              onChange={(event) =>
                setPublicationAcknowledged(event.target.checked)
              }
              className="mt-0.5 h-4 w-4 shrink-0 accent-cerrado"
            />
            <span>
              Entendo que localização exata, endereço, texto e foto do aviso
              serão públicos. Li a{" "}
              <a
                href={PRIVACY_POLICY_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-cerrado underline underline-offset-2"
              >
                Política de Privacidade
              </a>
              {" e aceito as "}
              <a
                href={COMMUNITY_TERMS_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-cerrado underline underline-offset-2"
              >
                Regras da comunidade
              </a>
              .
            </span>
          </label>

          {error && (
            <p
              role="alert"
              className="border-l-2 border-terracota bg-terracota/[0.07] px-3 py-2 text-sm text-terracota"
            >
              {error}
            </p>
          )}
        </div>

        <div className="sticky bottom-0 border-t border-line bg-paper px-5 py-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 border border-line py-2.5 font-display text-sm font-semibold text-ash transition-colors hover:border-ink hover:text-ink"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || missing.length > 0}
              className={`flex-1 border py-2.5 font-display text-sm font-semibold transition-colors ${
                missing.length > 0
                  ? "cursor-not-allowed border-line bg-concrete text-ash"
                  : "border-terracota bg-terracota text-paper hover:bg-cerrado disabled:cursor-wait disabled:opacity-70"
              }`}
            >
              {submitting ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-paper border-t-transparent" />
                  Enviando…
                </span>
              ) : (
                "Publicar aviso"
              )}
            </button>
          </div>
          {missing.length > 0 && (
            <p role="status" className="mt-2 text-xs leading-relaxed text-ash">
              Falta: {missing.join(", ")}.
            </p>
          )}
        </div>
      </form>
    </div>
  )
}

const inputCls =
  "w-full border border-line bg-concrete/40 px-3 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ash/70 focus:border-cerrado focus:bg-paper"

function Label({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
      {children}
    </p>
  )
}

function Field({
  label,
  required,
  children,
}: {
  label: string
  required?: boolean
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
        {label}
        {required && <span className="text-terracota"> *</span>}
      </span>
      {children}
    </label>
  )
}
