import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const preparePhoto = vi.hoisted(() => vi.fn())
vi.mock("./reportPhoto", () => ({ prepareReportPhoto: preparePhoto }))

const getSession = vi.hoisted(() => vi.fn())
const upload = vi.hoisted(() => vi.fn())
const info = vi.hoisted(() => vi.fn())
vi.mock("./supabaseClient", () => ({
  supabase: { auth: { getSession }, storage: { from: () => ({ upload, info }) } },
}))
vi.mock("./reportService", () => ({
  ReportServiceError: class extends Error {
    constructor(public code: string, message: string) { super(message) }
  },
}))

const actor = "efbf72c0-65c4-4626-b38b-598c2896f80b"
const key = "b13ef8bb-ddde-457f-a504-250688624a98"
const row = { id: key, category: "buraco", title: "Buraco na rua", description: "Detalhes",
  ra: "Asa Sul", address: "Rua 1", lat: -15.8, lng: -47.9, photo: "", status: "aberto",
  confirmations: 1, createdAt: "2026-09-24T12:00:00Z", isOwner: true }
const input = { category: "buraco" as const, title: "Buraco na rua", description: "Detalhes",
  ra: "Asa Sul", address: "Rua 1", lat: -15.8, lng: -47.9, photoFile: null,
  idempotencyKey: key }

describe("reportWriteApi", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv("VITE_API_REPORT_WRITES_ENABLED", "true")
    vi.stubEnv("VITE_API_PHOTO_SANITIZE_ENABLED", "false")
    vi.stubEnv("VITE_API_URL", "https://api.example.com")
    getSession.mockReset().mockResolvedValue({ data: { session: { access_token: "test-token", user: { id: actor } } }, error: null })
    upload.mockReset().mockResolvedValue({ error: null })
    info.mockReset()
    preparePhoto.mockReset().mockImplementation(async (file: File) => file)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("uses only the server photo path when sanitization is enabled", async () => {
    vi.stubEnv("VITE_API_PHOTO_SANITIZE_ENABLED", "true")
    const file = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" })
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ photoPath: `${actor}/${key}.jpg` }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ report: row, initialVoteFailed: false }) })
    vi.stubGlobal("fetch", fetchMock)
    const { createReportViaApi } = await import("./reportWriteApi")
    await createReportViaApi({ ...input, photoFile: file })
    expect(fetchMock.mock.calls[0][0]).toBe(`https://api.example.com/api/v1/photos/${key}`)
    expect(upload).not.toHaveBeenCalled()
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).photoPath).toBe(`${actor}/${key}.jpg`)
  })

  it("does not fall back to direct uploads on failed validation", async () => {
    vi.stubEnv("VITE_API_PHOTO_SANITIZE_ENABLED", "true")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 422 }))
    const { createReportViaApi } = await import("./reportWriteApi")
    await expect(createReportViaApi({ ...input, photoFile: new File(["jpeg"], "photo.jpg", { type: "image/jpeg" }) })).rejects.toThrow("validar a foto")
    expect(upload).not.toHaveBeenCalled()
  })

  it("sends only public fields and a stable key to the create endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ report: row, initialVoteFailed: false }) })
    vi.stubGlobal("fetch", fetchMock)
    const { createReportViaApi, useReportWriteApi } = await import("./reportWriteApi")
    expect(useReportWriteApi()).toBe(true)
    await createReportViaApi(input)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe("https://api.example.com/api/v1/reports")
    expect(options.headers["Idempotency-Key"]).toBe(key)
    expect(options.headers.Authorization).toBe("Bearer test-token")
    expect(JSON.parse(options.body)).toEqual({ category: "buraco", title: "Buraco na rua",
      description: "Detalhes", ra: "Asa Sul", address: "Rua 1", lat: -15.8, lng: -47.9, photoPath: null })
  })

  it.each([
    { statusCode: "409" },
    { statusCode: "400", error: "Duplicate" },
    { statusCode: "400", code: "ResourceAlreadyExists" },
  ])("reuses the same photo path after a lost response (%j)", async (duplicate) => {
    const file = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" })
    upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: duplicate })
    info.mockResolvedValue({ data: { metadata: { size: file.size, mimetype: file.type } }, error: null })
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ report: row, initialVoteFailed: false }) })
    vi.stubGlobal("fetch", fetchMock)
    const { createReportViaApi } = await import("./reportWriteApi")
    await expect(createReportViaApi({ ...input, photoFile: file })).rejects.toThrow()
    await createReportViaApi({ ...input, photoFile: file })
    expect(upload.mock.calls[0][0]).toBe(`${actor}/${key}.jpg`)
    expect(upload.mock.calls[1][0]).toBe(`${actor}/${key}.jpg`)
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBe(key)
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe(key)
  })

  it("uploads the normalized bytes and MIME before sending the photo path", async () => {
    const original = new File(["source"], "photo.webp", { type: "image/webp" })
    const prepared = new File(["normalized"], "foto.jpg", { type: "image/jpeg" })
    preparePhoto.mockResolvedValueOnce(prepared)
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true,
      json: async () => ({ report: row, initialVoteFailed: false }) }))
    const { createReportViaApi } = await import("./reportWriteApi")
    await createReportViaApi({ ...input, photoFile: original })
    expect(preparePhoto).toHaveBeenCalledWith(original)
    expect(upload).toHaveBeenCalledWith(`${actor}/${key}.jpg`, prepared,
      { contentType: "image/jpeg", upsert: false })
  })

  it("shows the report quota response from the API", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 429 })
    vi.stubGlobal("fetch", fetchMock)
    const { createReportViaApi } = await import("./reportWriteApi")
    await expect(createReportViaApi(input)).rejects.toThrow("Limite de publica")
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(upload).not.toHaveBeenCalled()
  })

  it("stops before the API call when Storage rejects a photo quota", async () => {
    upload.mockResolvedValue({ error: { statusCode: "429", code: "PT429" } })
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { createReportViaApi } = await import("./reportWriteApi")
    await expect(createReportViaApi({ ...input, photoFile: new File(["jpeg"], "photo.jpg", { type: "image/jpeg" }) }))
      .rejects.toThrow("Limite de fotos")
    expect(fetchMock).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  it("does not fall back to a direct write on an API failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }))
    const { deleteReportViaApi } = await import("./reportWriteApi")
    await expect(deleteReportViaApi(key)).rejects.toThrow("Atualize os avisos")
    expect(upload).not.toHaveBeenCalled()
  })
})
