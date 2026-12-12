import { supabase } from "./supabaseClient"
import { ReportServiceError } from "./reportService"
import { apiClientIdentityHeader } from "./apiClientIdentity"

const baseUrl = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "")
export function useSanitizedPhotoApi(): boolean {
  return import.meta.env.VITE_API_PHOTO_SANITIZE_ENABLED === "true"
}

export async function uploadSanitizedPhoto(file: File, actor: string, fileId: string): Promise<string> {
  const message = "Não foi possível validar a foto. Selecione a foto novamente."
  if (!baseUrl || !supabase || file.size > 4 * 1024 * 1024) {
    throw new ReportServiceError("photo_upload", message)
  }
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session?.access_token || data.session.user?.id !== actor) {
    throw new ReportServiceError("photo_upload", "Entre na sua conta novamente antes de enviar a foto.")
  }
  try {
    const response = await fetch(`${baseUrl}/api/v1/photos/${encodeURIComponent(fileId)}`, {
      method: "POST",
      headers: {...apiClientIdentityHeader(), Authorization: `Bearer ${data.session.access_token}`,
        "Content-Type": file.type},
      body: file,
    })
    if (response.status === 429) {
      throw new ReportServiceError("photo_upload", "Limite de fotos atingido. Aguarde antes de enviar outra.")
    }
    if (!response.ok) throw new ReportServiceError("photo_upload", message)
    const result: unknown = await response.json()
    const path = `${actor}/${fileId}.jpg`
    if (!result || typeof result !== "object" || (result as {photoPath?: unknown}).photoPath !== path) {
      throw new ReportServiceError("photo_upload", message)
    }
    return path
  } catch (error) {
    if (error instanceof ReportServiceError) throw error
    throw new ReportServiceError("photo_upload", message)
  }
}
