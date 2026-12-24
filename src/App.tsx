import { useCallback, useEffect, useRef, useState } from "react"
import {
  MapContainer,
  TileLayer,
  Marker,
  useMap,
  useMapEvents,
} from "react-leaflet"
import L from "leaflet"
import {
  CATEGORIES,
  RA_CENTER,
  type CategoryId,
  type Report,
  type Status,
} from "./data"
import { NewReportForm } from "./NewReportForm"
import { ReportDetail, type EditReportData } from "./ReportDetail"
import { ReportList } from "./ReportList"
import {
  fetchReports,
  fetchMyVotes,
  createReport as createReportApi,
  setReportVote as setReportVoteApi,
  deleteReport as deleteReportApi,
  updateReport as updateReportApi,
  changeReportStatus as changeReportStatusApi,
  fetchOperatorAccess,
  fetchReportStatusHistory,
  ReportServiceError,
  type ReportBounds,
  type ReportStatusHistory,
} from "./lib/reportService"
import { useAuth, displayName } from "./auth/AuthProvider"
import { AuthModal } from "./auth/AuthModal"
import { ProfilePanel } from "./ProfilePanel"
import { AccountDeletionEntry } from "./AccountDeletion"
import { getCurrentPosition, type LatLng } from "./lib/gps"
import { parseCoordinates } from "./lib/coordinates"
import { PRIVACY_POLICY_URL } from "./lib/privacy"

const CATEGORY_LIST = Object.values(CATEGORIES)
const REPORTS_PER_VIEWPORT = 200
const VIEWPORT_DEBOUNCE_MS = 300

type StatusHistoryState = {
  reportId: string
  operatorId: string
  entries: ReportStatusHistory[]
  loading: boolean
}

function makeIcon(category: CategoryId, active: boolean) {
  const c = CATEGORIES[category]
  return L.divIcon({
    className: `pin-marker ${active ? "pin-active" : ""}`,
    html: `<div class="pin" style="background:${c.color}"><span>${c.emoji}</span></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 36],
    popupAnchor: [0, -34],
  })
}

function MapController({
  focus,
  onMapClick,
  adding,
}: {
  focus: Report | null
  onMapClick: (lat: number, lng: number) => void
  adding: boolean
}) {
  const map = useMap()
  const last = useRef<string | null>(null)
  if (focus && last.current !== focus.id) {
    last.current = focus.id
    map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), 15), {
      duration: 0.8,
    })
  }
  useMapEvents({
    click(e) {
      if (adding) onMapClick(e.latlng.lat, e.latlng.lng)
    },
  })
  return null
}

// Marcador transitório do ponto escolhido para o novo aviso. O ciclo de
// vida é explícito: a camada entra no mapa no efeito e sai no cleanup,
// que roda ao cancelar (botão ou X), ao publicar e ao trocar de ponto.
// Não depender só do unmount declarativo evita que o pin do rascunho
// sobre no mapa depois do cancelamento, parecendo um aviso criado; a
// vista (centro e zoom) não é tocada aqui.
function DraftMarker({ coords }: { coords: LatLng }) {
  const map = useMap()

  useEffect(() => {
    const marker = L.marker([coords.lat, coords.lng], {
      icon: makeIcon("outro", true),
    })
    marker.addTo(map)
    return () => {
      marker.remove()
    }
  }, [map, coords.lat, coords.lng])

  return null
}

function getReportBounds(map: L.Map): ReportBounds {
  const bounds = map.getBounds()
  const round = (value: number) => Math.round(value * 100_000) / 100_000

  return {
    south: round(bounds.getSouth()),
    west: round(bounds.getWest()),
    north: round(bounds.getNorth()),
    east: round(bounds.getEast()),
  }
}

type MapView = { lat: number; lng: number; zoom: number }

function MapViewportObserver({
  onBoundsChange,
  onViewChange,
}: {
  onBoundsChange: (bounds: ReportBounds) => void
  onViewChange: (view: MapView) => void
}) {
  const map = useMap()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const publishBounds = useCallback(() => {
    onBoundsChange(getReportBounds(map))
  }, [map, onBoundsChange])

  const publishView = useCallback(() => {
    const center = map.getCenter()
    onViewChange({ lat: center.lat, lng: center.lng, zoom: map.getZoom() })
  }, [map, onViewChange])

  const scheduleBounds = useCallback(() => {
    publishView()
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(publishBounds, VIEWPORT_DEBOUNCE_MS)
  }, [publishBounds, publishView])

  useMapEvents({
    moveend: scheduleBounds,
    zoomend: scheduleBounds,
  })

  useEffect(() => {
    publishBounds()
    publishView()
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [publishBounds, publishView])

  return null
}

export default function App() {
  const { user, loading: authLoading, signOut, updateDisplayName } = useAuth()

  const [reports, setReports] = useState<Report[]>([])
  const [reportsUserId, setReportsUserId] = useState<string | null>(null)
  const [queryBounds, setQueryBounds] = useState<ReportBounds | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeCats, setActiveCats] = useState<Set<CategoryId>>(new Set())
  const [statusFilter, setStatusFilter] = useState<Status | "todos">("todos")
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<LatLng | null>(null)
  const [showCoordsForm, setShowCoordsForm] = useState(false)
  const [coordsLat, setCoordsLat] = useState("")
  const [coordsLng, setCoordsLng] = useState("")
  const [coordsError, setCoordsError] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [voted, setVoted] = useState<Set<string>>(new Set())
  const [votesUserId, setVotesUserId] = useState<string | null>(null)
  const votesUnavailable = Boolean(user && votesUserId !== user.id)
  const [votingReportIds, setVotingReportIds] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [showAuth, setShowAuth] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  // Confirmação antes de encerrar a sessão: um clique acidental em
  // "Sair" (cabeçalho ou perfil) não pode deslogar sem aviso.
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false)
  const [deletionOpen, setDeletionOpen] = useState(false)
  const [showMyReports, setShowMyReports] = useState(false)
  // O filtro "Meus avisos" só existe com sessão: sem usuário, a lista e a
  // mensagem de estado vazio voltam a ser as gerais do visitante.
  const myReportsFilterActive = showMyReports && Boolean(user)
  const [refreshing, setRefreshing] = useState(false)
  const [querying, setQuerying] = useState(false)
  // Confirmação transitória da atualização manual: sem ela, o clique só
  // mudava o "Carregado às HH:MM" — invisível dentro do mesmo minuto — e
  // parecia que nada tinha acontecido.
  const [refreshConfirmed, setRefreshConfirmed] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [dataSource, setDataSource] = useState<"demo" | "supabase" | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)
  const [operatorUserId, setOperatorUserId] = useState<string | null>(null)
  const [historyResult, setHistoryResult] = useState<StatusHistoryState | null>(
    null,
  )
  const [historyRevision, setHistoryRevision] = useState(0)
  const [reloadRevision, setReloadRevision] = useState(0)
  // Troca de identidade (sair, sessão expirada em outra aba ou entrar
  // direto em outra conta, A -> B): nenhum estado da conta anterior pode
  // sobreviver na tela. Sem limpar avisos/votos/seleção/rascunho, uma
  // recarga que falhasse deixava "Meus avisos", o "Você confirmou" e os
  // botões Editar/Excluir da conta A visíveis para o visitante ou para
  // a conta B (a RLS recusaria a mutação, mas a interface vazava a
  // autoria e o voto de A), e o formulário de novo aviso aberto
  // atravessava a expiração. Só a transição a partir de uma conta
  // autenticada limpa; as escolhas de quem nunca entrou (filtros de
  // visitante) são mantidas. O ajuste acontece durante a renderização
  // (padrão do React para estado derivado de uma mudança de
  // prop/contexto), e não num efeito: com efeito, o primeiro quadro
  // pós-saída ainda mostrava os filtros antigos e disparava uma
  // consulta com eles, substituída logo depois pela consulta já sem
  // filtros — o "Atualizar avisos" girando e o filtro de tipo tingido
  // no meio da transição. Ajustando aqui, a transição assenta num
  // quadro só e recarrega o feed da nova identidade uma única vez; o
  // indicador ocupado dessa recarga real continua visível enquanto ela
  // dura, e se ela falhar a tela fica vazia com o erro, sem resíduo
  // da conta anterior.
  const [sessionUserId, setSessionUserId] = useState<string | null>(null)
  if (!authLoading && sessionUserId !== (user?.id ?? null)) {
    const previousUserId = sessionUserId
    setSessionUserId(user?.id ?? null)
    if (previousUserId) {
      setReports([])
      setReportsUserId(null)
      setTruncated(false)
      setSelectedId(null)
      setActiveCats(new Set())
      setStatusFilter("todos")
      setAdding(false)
      setDraft(null)
      setShowCoordsForm(false)
      setCoordsLat("")
      setCoordsLng("")
      setCoordsError(null)
      setSheetOpen(false)
      setVoted(new Set())
      setVotesUserId(null)
      setVotingReportIds(new Set())
      setShowProfile(false)
      setShowSignOutConfirm(false)
      setShowMyReports(false)
      setRefreshConfirmed(false)
      setToast(null)
      setDataSource(null)
      setLoadError(null)
      setLoadedAt(null)
      setOperatorUserId(null)
      setHistoryResult(null)
    }
  }
  const mapRef = useRef<L.Map | null>(null)
  const hasLoadedRef = useRef(false)
  const loadRequestRef = useRef(0)
  const voteRequestsRef = useRef(new Set<string>())
  const activeUserIdRef = useRef(user?.id)

  useEffect(() => {
    activeUserIdRef.current = user?.id
  }, [user?.id])

  // Overlays (exclusão de conta, perfil e login) não podem mover o mapa:
  // nenhum caminho do código reseta a vista ao fechar um diálogo, mas a
  // auditoria ao vivo de 13/12 viu o zoom abrir ao fechar a exclusão pelo
  // X — efeito colateral do diálogo modal/navegador sobre o Leaflet.
  // Registramos a última vista fora de overlay e a restauramos ao fechar,
  // como o cancelamento do novo aviso já preserva o ponto escolhido.
  const overlayOpen =
    showAuth || showProfile || deletionOpen || showSignOutConfirm
  const overlayOpenRef = useRef(false)
  const lastMapViewRef = useRef<MapView | null>(null)
  const selectedAtOverlayOpenRef = useRef<string | null>(null)

  const handleViewChange = useCallback((view: MapView) => {
    if (!overlayOpenRef.current) lastMapViewRef.current = view
  }, [])

  useEffect(() => {
    const wasOpen = overlayOpenRef.current
    overlayOpenRef.current = overlayOpen
    if (overlayOpen && !wasOpen) {
      selectedAtOverlayOpenRef.current = selectedId
      return
    }
    if (overlayOpen || !wasOpen) return
    // Fechar o perfil selecionando um aviso voa até ele de propósito:
    // a restauração não pode desfazer esse voo.
    if (selectedId !== selectedAtOverlayOpenRef.current) return
    const map = mapRef.current
    const saved = lastMapViewRef.current
    if (!map || !saved) return
    const center = map.getCenter()
    if (
      map.getZoom() !== saved.zoom ||
      Math.abs(center.lat - saved.lat) > 1e-9 ||
      Math.abs(center.lng - saved.lng) > 1e-9
    ) {
      map.setView([saved.lat, saved.lng], saved.zoom, { animate: false })
    }
  }, [overlayOpen, selectedId])

  useEffect(() => {
    if (!refreshConfirmed) return
    const timer = setTimeout(() => setRefreshConfirmed(false), 3000)
    return () => clearTimeout(timer)
  }, [refreshConfirmed])

  const invalidateReportQuery = useCallback(() => {
    loadRequestRef.current += 1
    setQuerying(false)
  }, [])

  const handleBoundsChange = useCallback((bounds: ReportBounds) => {
    setQueryBounds((current) => {
      if (
        current?.south === bounds.south &&
        current.west === bounds.west &&
        current.north === bounds.north &&
        current.east === bounds.east
      ) {
        return current
      }
      return bounds
    })
  }, [])

  // Consulta somente o viewport e os filtros atuais. Respostas antigas são ignoradas.
  // Retorna true somente quando esta consulta aplicou os dados na tela —
  // é o que autoriza a confirmação visível da atualização manual.
  const loadData = useCallback(async (): Promise<boolean> => {
    // A consulta seguinte usa o viewport atual depois que os votos terminarem.
    // Nenhuma consulta foi iniciada aqui: não deixe um "consultando" de
    // uma consulta substituída travar os botões de atualizar/tentar de novo.
    if (!queryBounds || voteRequestsRef.current.size > 0) {
      setQuerying(false)
      return false
    }

    const requestId = ++loadRequestRef.current
    if (!hasLoadedRef.current) setLoading(true)
    setQuerying(true)

    try {
      const result = await fetchReports({
        bounds: queryBounds,
        categories: [...activeCats],
        status: statusFilter === "todos" ? undefined : statusFilter,
        userId: user?.id,
        onlyMine: myReportsFilterActive,
        limit: REPORTS_PER_VIEWPORT,
      })
      if (requestId !== loadRequestRef.current) return false
      let votes = new Set<string>()
      let votesFailed = false
      try {
        votes = await fetchMyVotes(
          user?.id,
          result.reports.map((report) => report.id),
        )
      } catch {
        votesFailed = true
      }

      if (requestId !== loadRequestRef.current) return false

      setReports(result.reports)
      setReportsUserId(user?.id ?? null)
      setVoted(votes)
      setVotesUserId(votesFailed ? null : (user?.id ?? null))
      setTruncated(result.truncated)
      setDataSource(result.source)
      setLoadedAt(new Date())
      setLoadError(
        votesFailed
          ? "Os avisos foram carregados, mas suas confirmações estão indisponíveis. Tente novamente para votar."
          : null,
      )
      setSelectedId((current) =>
        current && result.reports.some((report) => report.id === current)
          ? current
          : null,
      )
      hasLoadedRef.current = true
      return true
    } catch (error) {
      if (requestId !== loadRequestRef.current) return false
      if (
        myReportsFilterActive &&
        error instanceof ReportServiceError &&
        error.code === "fetch_mine_unavailable"
      ) {
        setShowMyReports(false)
        setLoadError(null)
        setToast(error.message)
        return false
      }
      setLoadError(
        error instanceof Error
          ? error.message
          : "Não foi possível carregar os avisos. Tente novamente.",
      )
      return false
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false)
        setQuerying(false)
      }
    }
  }, [activeCats, queryBounds, myReportsFilterActive, statusFilter, user])

  useEffect(() => {
    if (authLoading) return
    void loadData()
    return () => {
      loadRequestRef.current += 1
    }
  }, [authLoading, loadData, reloadRevision])

  useEffect(() => {
    let active = true

    if (!user) {
      setOperatorUserId(null)
      return
    }

    setOperatorUserId(null)
    void fetchOperatorAccess().then((allowed) => {
      if (active) setOperatorUserId(allowed ? user.id : null)
    })

    return () => {
      active = false
    }
  }, [user])

  const isOperator = Boolean(user && operatorUserId === user.id)

  const historyMatchesSelection = Boolean(
    isOperator &&
      historyResult?.reportId === selectedId &&
      historyResult?.operatorId === user?.id,
  )
  const statusHistory = historyMatchesSelection ? historyResult!.entries : []
  const statusHistoryLoading = Boolean(
    isOperator &&
      selectedId &&
      (!historyMatchesSelection || historyResult?.loading),
  )

  useEffect(() => {
    if (!selectedId || !isOperator || !user) {
      setHistoryResult(null)
      return
    }

    let active = true
    const context = { reportId: selectedId, operatorId: user.id }
    setHistoryResult({ ...context, entries: [], loading: true })

    void fetchReportStatusHistory(selectedId).then(
      (entries) => {
        if (active) setHistoryResult({ ...context, entries, loading: false })
      },
      (error: unknown) => {
        if (!active) return
        setHistoryResult({ ...context, entries: [], loading: false })
        setToast(
          error instanceof Error
            ? error.message
            : "Não foi possível carregar o histórico de status.",
        )
      },
    )

    return () => {
      active = false
    }
  }, [isOperator, selectedId, user?.id, historyRevision])

  // Pull-to-refresh / refresh manual
  const handleRefresh = async () => {
    setRefreshing(true)
    setRefreshConfirmed(false)
    try {
      // Só confirma quando a consulta realmente aplicou dados novos;
      // erro, consulta substituída ou adiada não mostram "Atualizado".
      if (await loadData()) setRefreshConfirmed(true)
    } finally {
      setRefreshing(false)
    }
  }

  // GPS: centralizar mapa na localização real
  const handleGps = async () => {
    const result = await getCurrentPosition()

    if (result.success) {
      if (mapRef.current) {
        mapRef.current.flyTo([result.position.lat, result.position.lng], 15, {
          duration: 1,
        })
      }
    } else {
      // Mensagem amigável conforme o motivo
      const messages: Record<string, string> = {
        denied:
          "📍 Localização bloqueada. Habilite nas configurações do navegador/celular.",
        timeout: "📍 Tempo esgotado ao buscar localização. Tente novamente.",
        unavailable: "📍 GPS indisponível no momento. Tente novamente.",
      }
      setToast(messages[result.reason ?? "unavailable"])
      setTimeout(() => setToast(null), 4000)

      // Mesmo sem GPS, centraliza em Brasília
      if (mapRef.current) {
        mapRef.current.flyTo([result.position.lat, result.position.lng], 12, {
          duration: 1,
        })
      }
    }
  }

  const selected = reports.find((r) => r.id === selectedId) ?? null

  const visible = reports

  const toggleCat = (id: CategoryId) =>
    setActiveCats((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })

  const openReports = reports.filter((r) => r.status !== "resolvido").length

  // Gate: exige login para criar aviso
  const startAdding = () => {
    if (!user) {
      setShowAuth(true)
      return
    }
    setShowCoordsForm(false)
    setCoordsLat("")
    setCoordsLng("")
    setCoordsError(null)
    setAdding(true)
    setSelectedId(null)
    setSheetOpen(false)
  }

  // Leva o mapa até o ponto escolhido (por toque ou por coordenadas
  // digitadas), sem nunca afastar o zoom atual: o formulário abre sobre o
  // ponto, para o usuário conferir o local antes de publicar.
  const createDraft = useCallback((coords: LatLng) => {
    const map = mapRef.current
    if (map) {
      map.flyTo([coords.lat, coords.lng], Math.max(map.getZoom(), 15), {
        duration: 0.8,
      })
    }
    setDraft(coords)
  }, [])

  // Cancela o fluxo do novo aviso, na etapa de marcar o ponto ou no
  // formulário: limpar o rascunho desmonta o DraftMarker, cujo cleanup
  // remove o pin do mapa. O mapa fica no ponto escolhido: voltar à vista
  // anterior ao rascunho era a regressão — o mapa nunca voava até o
  // ponto, e o cancelamento o devolvia ativamente para a vista geral do
  // DF (zoom 12).
  const cancelDraft = useCallback(() => {
    setDraft(null)
    setAdding(false)
  }, [])

  const selectReport = (id: string) => {
    setSelectedId(id)
    // Sair do fluxo de novo aviso também encerra o rascunho: sem isso o
    // formulário e o pin do ponto ficariam sobre o aviso selecionado.
    setDraft(null)
    setAdding(false)
    setSheetOpen(false)
  }

  const submitReport = async (
    data: Omit<Report, "id" | "createdAt" | "confirmations" | "status"> & {
      photoFile: File | null
      idempotencyKey: string
    },
  ) => {
    const result = await createReportApi({
      category: data.category,
      title: data.title,
      description: data.description,
      ra: data.ra,
      address: data.address,
      lat: data.lat,
      lng: data.lng,
      photoFile: data.photoFile,
      idempotencyKey: data.idempotencyKey,
      authorId: user?.id,
    })
    // Publicação que termina depois da troca de identidade não pode
    // ressuscitar o aviso (nem a seleção/voto) da conta anterior na
    // tela da nova identidade; a recarga dela já mostra o feed certo.
    if (activeUserIdRef.current !== user?.id) return
    const report = result.report

    invalidateReportQuery()
    setActiveCats(new Set())
    setStatusFilter("todos")
    setReports((prev) => [report, ...prev])
    setVoted((prev) => {
      const next = new Set(prev)
      if (result.initialVoteFailed) next.delete(report.id)
      else next.add(report.id)
      return next
    })
    setSelectedId(report.id)

    if (result.initialVoteFailed) {
      setToast(
        "O aviso foi publicado, mas a confirmação inicial não pôde ser registrada.",
      )
      setReloadRevision((revision) => revision + 1)
    }

    setDraft(null)
    setAdding(false)
    // Rascunho consumido: o mapa já voa para o aviso publicado via
    // MapController.
  }

  // Gate: exige login para votar
  const handleToggleVote = async (id: string) => {
    if (!user) {
      setShowAuth(true)
      return
    }

    if (voteRequestsRef.current.has(id)) return
    if (votesUnavailable) return

    const has = voted.has(id)
    const desiredVote = !has
    voteRequestsRef.current.add(id)
    invalidateReportQuery()
    setVotingReportIds((current) => new Set(current).add(id))

    // Atualização otimista na UI
    setReports((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, confirmations: r.confirmations + (has ? -1 : 1) }
          : r,
      ),
    )
    setVoted((prev) => {
      const next = new Set(prev)
      has ? next.delete(id) : next.add(id)
      return next
    })

    try {
      const result = await setReportVoteApi(id, desiredVote)
      if (activeUserIdRef.current !== user.id) return
      setReports((prev) =>
        prev.map((report) =>
          report.id === id && result.confirmations !== null
            ? { ...report, confirmations: result.confirmations }
            : report,
        ),
      )
      setVoted((prev) => {
        const next = new Set(prev)
        result.voted ? next.add(id) : next.delete(id)
        return next
      })
    } catch (error) {
      if (activeUserIdRef.current !== user.id) return
      setReports((prev) =>
        prev.map((report) =>
          report.id === id
            ? {
                ...report,
                confirmations: Math.max(
                  0,
                  report.confirmations + (has ? 1 : -1),
                ),
              }
            : report,
        ),
      )
      setVoted((prev) => {
        const next = new Set(prev)
        has ? next.add(id) : next.delete(id)
        return next
      })
      setToast(
        error instanceof Error
          ? error.message
          : "Não foi possível atualizar sua confirmação.",
      )
    } finally {
      voteRequestsRef.current.delete(id)
      setVotingReportIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
      // Recarrega também consultas adiadas durante o voto, usando os filtros atuais.
      setReloadRevision((revision) => revision + 1)
    }
  }

  // Excluir aviso (somente autor)
  const handleDelete = async (id: string) => {
    const authorId = user?.id
    const result = await deleteReportApi(id)
    if (activeUserIdRef.current !== authorId) return
    invalidateReportQuery()
    setReports((prev) => prev.filter((r) => r.id !== id))
    setSelectedId((current) => (current === id ? null : current))
    if (result.photoCleanupFailed) {
      setToast(
        "O aviso foi excluído, mas a foto não pôde ser removida do armazenamento.",
      )
    }
    setReloadRevision((revision) => revision + 1)
  }

  // Editar aviso (somente autor)
  const handleEdit = async (id: string, data: EditReportData) => {
    if (!user) {
      setShowAuth(true)
      throw new Error("Entre na sua conta novamente para editar o aviso.")
    }

    const current = reports.find((report) => report.id === id)
    const result = await updateReportApi({
      id,
      authorId: user.id,
      ...data,
      currentPhotoUrl: current?.photo,
    })
    if (activeUserIdRef.current !== user.id) return
    invalidateReportQuery()
    setReports((prev) =>
      prev.map((report) => (report.id === id ? result.report : report)),
    )
    if (result.photoCleanupFailed) {
      setToast(
        "As alterações foram salvas, mas a foto anterior não pôde ser removida.",
      )
    }
    setReloadRevision((revision) => revision + 1)
  }

  const handleStatusChange = async (
    id: string,
    nextStatus: Status,
    reason: string,
  ) => {
    const current = reports.find((report) => report.id === id)
    if (!current) throw new Error("Aviso não encontrado.")

    const operatorId = user?.id
    await changeReportStatusApi({
      reportId: id,
      currentStatus: current.status,
      nextStatus,
      reason,
    })
    if (activeUserIdRef.current !== operatorId) return

    invalidateReportQuery()
    setReports((previous) =>
      previous.map((report) =>
        report.id === id ? { ...report, status: nextStatus } : report,
      ),
    )
    setHistoryRevision((revision) => revision + 1)
    setToast("Status atualizado e registrado no histórico.")
    setReloadRevision((revision) => revision + 1)
  }

  const userName = displayName(user)

  return (
    <div className="grid h-full grid-rows-[auto_1fr] bg-concrete text-ink safe-area-top">
      {/* Top bar */}
      <header className="z-[600] flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line bg-paper px-4 py-2.5 safe-sides sm:px-5 sm:py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-9 w-9 place-items-center bg-cerrado text-paper max-[359px]:hidden">
            <span className="font-display text-lg font-extrabold leading-none">
              Z
            </span>
          </div>
          <div className="leading-none">
            <h1 className="font-display text-xl font-extrabold tracking-tight">
              Zela<span className="text-cerrado">DF</span>
            </h1>
            <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
              Mapa cidadão · DF
            </p>
          </div>
        </div>

        <div className="hidden items-center gap-6 md:flex">
          <Stat
            value={reports.length}
            label={truncated ? "mais recentes" : "nesta área"}
          />
          <span className="h-8 w-px bg-line" />
          <Stat value={openReports} label="em aberto" accent />
        </div>

        <div className="flex items-center gap-2">
          <a
            href={PRIVACY_POLICY_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Política de Privacidade"
            title="Política de Privacidade"
            className="flex h-8 w-8 items-center justify-center text-ash transition-colors hover:text-cerrado sm:h-auto sm:w-auto sm:font-mono sm:text-[10px] sm:uppercase sm:underline sm:underline-offset-2"
          >
            <span aria-hidden="true" className="text-base sm:hidden">
              ⓘ
            </span>
            <span className="hidden sm:inline">Privacidade</span>
          </a>

          <AccountDeletionEntry
            authenticatedTriggerOnly
            onOpenChange={setDeletionOpen}
          />
          {user ? (
            <UserBadge
              name={userName}
              onOpenProfile={() => setShowProfile(true)}
              onSignOut={() => setShowSignOutConfirm(true)}
            />
          ) : (
            <button
              onClick={() => setShowAuth(true)}
              className="border border-line px-3 py-2 font-display text-sm font-semibold text-ink transition-colors hover:border-cerrado hover:text-cerrado"
            >
              Entrar
            </button>
          )}

          <button
            onClick={startAdding}
            className="flex items-center gap-2 bg-terracota px-3.5 py-2.5 font-display text-sm font-semibold text-paper transition-colors hover:bg-cerrado"
          >
            <span className="text-base leading-none">＋</span>
            <span className="hidden sm:inline">Novo aviso</span>
            <span className="sm:hidden">Avisar</span>
          </button>
        </div>
      </header>

      <div className="relative grid min-h-0 grid-cols-1 lg:grid-cols-[380px_1fr]">
        {/* Desktop sidebar */}
        <aside className="scroll-thin hidden min-h-0 overflow-y-auto border-r border-line bg-paper lg:block">
          <ReportList
            reports={visible}
            selectedId={selectedId}
            activeCats={activeCats}
            statusFilter={statusFilter}
            truncated={truncated}
            loadError={loadError}
            loadedAt={loadedAt}
            onToggleCat={toggleCat}
            onStatus={setStatusFilter}
            onSelect={selectReport}
            showMyReports={myReportsFilterActive}
            onToggleMyReports={
              user ? () => setShowMyReports((current) => !current) : undefined
            }
            onRetry={handleRefresh}
            onNewReport={startAdding}
          />
        </aside>

        {/* Map */}
        <main className="relative min-h-0">
          <MapContainer
            center={RA_CENTER}
            zoom={12}
            zoomControl={false}
            className="h-full w-full"
            ref={mapRef}
            style={{ cursor: adding ? "crosshair" : "" }}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
            />
            <MapController
              focus={selected}
              onMapClick={(lat, lng) => createDraft({ lat, lng })}
              adding={adding}
            />
            <MapViewportObserver
              onBoundsChange={handleBoundsChange}
              onViewChange={handleViewChange}
            />
            {visible.map((r) => (
              <Marker
                key={r.id}
                position={[r.lat, r.lng]}
                icon={makeIcon(r.category, selectedId === r.id)}
                eventHandlers={{ click: () => selectReport(r.id) }}
              />
            ))}
            {draft && <DraftMarker coords={draft} />}
          </MapContainer>

          {/* Loading overlay */}
          {loading && (
            <div className="absolute inset-0 z-[500] flex items-center justify-center bg-concrete/80 backdrop-blur-sm">
              <div className="flex flex-col items-center gap-3">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-cerrado border-t-transparent" />
                <p className="font-display text-sm font-semibold text-cerrado">
                  Carregando avisos…
                </p>
              </div>
            </div>
          )}

          {(loadError || dataSource === "demo") && !loading && (
            <div
              role={loadError ? "alert" : "status"}
              className={`absolute left-3 z-[500] max-w-[calc(100%-11rem)] border px-3 py-2 text-xs shadow-md ${
                adding && !draft ? "top-16" : "top-3"
              } ${
                loadError
                  ? "border-terracota bg-paper text-terracota"
                  : "border-cerrado bg-paper text-cerrado-deep"
              }`}
            >
              <p>
                {loadError
                  ? loadError
                  : "Modo demonstração: os avisos exibidos são exemplos locais."}
              </p>
              {loadError && (
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="mt-1 font-mono text-[10px] uppercase underline underline-offset-2 disabled:opacity-50"
                >
                  tentar novamente
                </button>
              )}
            </div>
          )}

          {/* Adding banner */}
          {adding && !draft && (
            <div className="animate-drop pointer-events-none absolute left-1/2 top-4 z-[500] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 border border-cerrado bg-cerrado px-4 py-2.5 text-center text-sm font-medium text-paper shadow-lg">
              Toque no mapa para marcar o local
              <button
                onClick={() => {
                  // Mesmo cancelamento do formulário: encerra o fluxo e
                  // garante que nenhum pin de rascunho fique no mapa.
                  cancelDraft()
                  setShowCoordsForm(false)
                }}
                className="pointer-events-auto ml-3 font-mono text-[10px] uppercase tracking-wider underline underline-offset-2"
              >
                cancelar
              </button>
              {!showCoordsForm && (
                <button
                  type="button"
                  onClick={() => setShowCoordsForm(true)}
                  className="pointer-events-auto mt-2 block w-full border border-paper/60 px-3 py-1.5 text-xs font-semibold underline underline-offset-2"
                >
                  Digitar coordenadas
                </button>
              )}
              {showCoordsForm && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    const result = parseCoordinates(coordsLat, coordsLng)
                    // Comparação explícita: discrimina a união
                    // ParsedCoordinates ("" também é falsy, então um teste
                    // de truthiness não estreitaria result.coords).
                    if (result.error !== null) {
                      setCoordsError(result.error)
                      return
                    }
                    setCoordsError(null)
                    setShowCoordsForm(false)
                    createDraft(result.coords)
                  }}
                  className="pointer-events-auto mt-3 border-t border-paper/40 pt-3 text-left"
                >
                  <p className="text-xs font-semibold">Digitar coordenadas</p>
                  <p className="mt-1 text-xs opacity-90">
                    Use coordenadas decimais, por exemplo -15.7939, -47.8828.
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="block text-left">
                      <span className="block text-[11px]">Latitude</span>
                      <input
                        value={coordsLat}
                        onChange={(event) => setCoordsLat(event.target.value)}
                        inputMode="decimal"
                        placeholder="Ex.: -15.7939"
                        className="mt-1 w-full border border-paper/60 bg-transparent px-2 py-1.5 text-sm text-paper placeholder:text-paper/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-paper"
                      />
                    </label>
                    <label className="block text-left">
                      <span className="block text-[11px]">Longitude</span>
                      <input
                        value={coordsLng}
                        onChange={(event) => setCoordsLng(event.target.value)}
                        inputMode="decimal"
                        placeholder="Ex.: -47.8828"
                        className="mt-1 w-full border border-paper/60 bg-transparent px-2 py-1.5 text-sm text-paper placeholder:text-paper/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-paper"
                      />
                    </label>
                  </div>
                  {coordsError && (
                    <p role="alert" className="mt-2 text-xs font-semibold">
                      {coordsError}
                    </p>
                  )}
                  <div className="mt-2 flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 border border-paper bg-paper px-3 py-1.5 text-xs font-semibold text-cerrado"
                    >
                      Usar estas coordenadas
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCoordsForm(false)
                        setCoordsError(null)
                      }}
                      className="flex-1 border border-paper/60 px-3 py-1.5 text-xs font-semibold"
                    >
                      Voltar
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Map controls: GPS + Refresh. Inset de 1rem (right-4/top-4, o
              mesmo respiro da legenda e do cabeçalho) mais a safe-area
              lateral, para o botão e o aviso "Atualizado ✓" não encostarem
              na borda direita do mapa nem em telas com notch em paisagem. */}
          <div className="safe-sides absolute right-4 top-4 z-[500] flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={handleGps}
              className="grid h-10 w-10 place-items-center border border-line bg-paper text-cerrado shadow-md transition-colors hover:bg-concrete"
              aria-label="Minha localização"
              title="Minha localização"
            >
              {/* Mira/alvo, não pin: o 📍 vermelho anterior se confundia
                  com o pin de um aviso (ou do rascunho) no mapa. O traço
                  azul-cerrado segue a cor dos demais controles do mapa. */}
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
                focusable="false"
              >
                <circle cx="12" cy="12" r="7" />
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
                <circle
                  cx="12"
                  cy="12"
                  r="1.5"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              // Atualizar manualmente fica sempre disponível (só não durante
              // outra atualização): a consulta recarrega o feed público e
              // consultas concorrentes são descartadas pelo requestId.
              disabled={refreshing}
              aria-busy={refreshing || querying}
              className="flex h-10 items-center gap-1.5 whitespace-nowrap border border-line bg-paper px-3 text-xs font-semibold shadow-md transition-colors hover:bg-concrete disabled:opacity-50"
              aria-label="Atualizar avisos"
              title="Atualizar avisos"
            >
              {refreshing || querying ? (
                <span
                  aria-hidden="true"
                  className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-cerrado border-t-transparent"
                />
              ) : (
                <span aria-hidden="true">🔄</span>
              )}
              Atualizar avisos
            </button>
            {(refreshing || refreshConfirmed) && (
              <p
                role="status"
                className="border border-cerrado bg-paper px-2 py-1 text-xs font-semibold text-cerrado-deep shadow-md"
              >
                {refreshing ? "Atualizando…" : "Atualizado ✓"}
              </p>
            )}
          </div>

          {/* Legend (desktop) */}
          <div className="absolute bottom-4 left-4 z-[500] hidden border border-line bg-paper/95 px-3 py-2.5 backdrop-blur lg:block">
            <p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.18em] text-ash">
              Legenda
            </p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1">
              {CATEGORY_LIST.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-1.5 text-[11px] text-ash"
                >
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ background: c.color }}
                  />
                  {c.label}
                </div>
              ))}
            </div>
          </div>

          {/* Mobile: floating buttons */}
          <div className="safe-bottom absolute bottom-4 left-1/2 z-[500] flex -translate-x-1/2 gap-2 lg:hidden">
            <button
              onClick={() => setSheetOpen(true)}
              className="border border-ink bg-ink px-5 py-2.5 font-display text-sm font-semibold text-paper shadow-lg"
            >
              ▤ Avisos{" "}
              <span className="font-mono text-xs opacity-70">
                ({visible.length})
              </span>
            </button>
            {user && (
              <button
                type="button"
                aria-label="Meus avisos"
                aria-pressed={showMyReports}
                title="Filtrar meus avisos"
                onClick={() => {
                  setShowMyReports((p) => !p)
                }}
                className={`border px-3 py-2.5 font-display text-sm font-semibold shadow-lg transition-colors ${
                  showMyReports
                    ? "border-cerrado bg-cerrado text-paper"
                    : "border-line bg-paper text-ink"
                }`}
              >
                👤 <span className="text-xs">Meus avisos</span>
              </button>
            )}
          </div>

          {/* Detail panel */}
          {selected && (
            <ReportDetail
              key={`${user?.id ?? "visitor"}:${selected.id}`}
              report={selected}
              hasVoted={voted.has(selected.id)}
              votePending={votingReportIds.has(selected.id)}
              voteUnavailable={votesUnavailable}
              isOwner={Boolean(user && selected.isOwner)}
              isOperator={isOperator}
              statusHistory={statusHistory}
              statusHistoryLoading={statusHistoryLoading}
              onClose={() => setSelectedId(null)}
              onVote={() => handleToggleVote(selected.id)}
              onDelete={handleDelete}
              onEdit={handleEdit}
              onStatusChange={handleStatusChange}
              onCommunityChanged={() => {
                invalidateReportQuery()
                setSelectedId(null)
                setToast("Autor bloqueado. Para desfazer, abra o Perfil.")
                setReloadRevision((value) => value + 1)
              }}
            />
          )}
        </main>
      </div>

      {/* Mobile bottom sheet with the list */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-[800] lg:hidden"
          onClick={() => setSheetOpen(false)}
        >
          <div className="absolute inset-0 bg-ink/40 backdrop-blur-sm" />
          <div
            className="animate-drop scroll-thin absolute inset-x-0 bottom-0 h-[80%] overflow-y-auto rounded-t-2xl border-t border-line bg-paper safe-bottom"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 flex items-center justify-between border-b border-line bg-paper px-5 py-3">
              <span className="font-display text-base font-bold">
                Avisos{" "}
                <span className="font-mono text-xs text-ash">
                  ({visible.length})
                </span>
              </span>
              <button
                onClick={() => setSheetOpen(false)}
                className="grid h-8 w-8 place-items-center text-ash hover:text-ink"
                aria-label="Fechar"
              >
                ✕
              </button>
            </div>
            <ReportList
              reports={visible}
              selectedId={selectedId}
              activeCats={activeCats}
              statusFilter={statusFilter}
              truncated={truncated}
              loadError={loadError}
              loadedAt={loadedAt}
              onToggleCat={toggleCat}
              onStatus={setStatusFilter}
              onSelect={selectReport}
              showMyReports={myReportsFilterActive}
              onToggleMyReports={
                user ? () => setShowMyReports((current) => !current) : undefined
              }
              onRetry={handleRefresh}
              onNewReport={startAdding}
            />
          </div>
        </div>
      )}

      {/* New report form */}
      {draft && (
        <NewReportForm
          coords={draft}
          onCancel={cancelDraft}
          onSubmit={submitReport}
        />
      )}

      {/* Auth modal */}
      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}

      {/* Profile panel */}
      {showProfile && user && (
        <ProfilePanel
          key={user.id}
          user={user}
          displayName={userName}
          showMyReports={showMyReports}
          reports={reportsUserId === user.id ? reports : null}
          onShowMyReports={() => {
            setShowMyReports(true)
            setShowProfile(false)
          }}
          onSelectReport={(id) => {
            setShowProfile(false)
            selectReport(id)
          }}
          onBlocksChanged={() => setReloadRevision((v) => v + 1)}
          onUpdateDisplayName={(name) => updateDisplayName(name ?? "")}
          onSignOut={() => {
            // O perfil fica montado atrás da confirmação (z menor):
            // cancelar volta ao painel como estava — nome ainda não
            // salvo e rolagem inclusos — em vez de cair no mapa, e
            // confirmar fecha os dois antes de deslogar.
            setShowSignOutConfirm(true)
          }}
          onClose={() => {
            // Com a confirmação aberta, o Escape dela não pode fechar
            // também o perfil que está atrás (ambos escutam o Escape).
            if (!showSignOutConfirm) setShowProfile(false)
          }}
        />
      )}

      {/* Confirmação de saída: cobre o "Sair" do cabeçalho e o do perfil */}
      {showSignOutConfirm && user && (
        <SignOutConfirmDialog
          onCancel={() => setShowSignOutConfirm(false)}
          onConfirm={() => {
            setShowSignOutConfirm(false)
            setShowProfile(false)
            void signOut()
          }}
        />
      )}

      {/* Toast notification */}
      {toast && (
        <div role="status" className="animate-drop fixed left-1/2 top-20 z-[900] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 border border-line bg-paper px-4 py-3 text-center text-sm text-ink shadow-lg safe-area-top lg:top-4">
          <p>{toast}</p>
          <button
            onClick={() => setToast(null)}
            className="mt-1 font-mono text-[10px] uppercase tracking-wider text-ash underline underline-offset-2 hover:text-ink"
          >
            fechar
          </button>
        </div>
      )}
    </div>
  )
}

// ── Sub-components ──

function Stat({
  value,
  label,
  accent,
}: {
  value: number
  label: string
  accent?: boolean
}) {
  return (
    <div className="text-right leading-none">
      <p
        className={`font-display text-2xl font-extrabold ${
          accent ? "text-terracota" : "text-ink"
        }`}
      >
        {value}
      </p>
      <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
        {label}
      </p>
    </div>
  )
}

function UserBadge({
  name,
  onOpenProfile,
  onSignOut,
}: {
  name: string
  onOpenProfile: () => void
  onSignOut: () => void
}) {
  const initial = name.charAt(0).toUpperCase()

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onOpenProfile}
        aria-label="Abrir perfil e meus avisos"
        className="flex items-center gap-2"
      >
        <div className="grid h-8 w-8 place-items-center bg-cerrado font-display text-sm font-bold text-paper">
          {initial}
        </div>
        <span
          title={name}
          className="hidden max-w-40 truncate text-xs font-semibold text-ink sm:block"
        >
          {name}
        </span>
      </button>
      {/* Mesmo alvo de clique e moldura dos botões vizinhos do cabeçalho
          (Entrar/Novo aviso), em vez de um link sublinhado pequeno colado
          no selo do perfil. */}
      <button
        type="button"
        onClick={onSignOut}
        className="whitespace-nowrap border border-line px-3 py-2 font-display text-sm font-semibold text-ink transition-colors hover:border-terracota hover:text-terracota"
      >
        Sair
      </button>
    </div>
  )
}

function SignOutConfirmDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  // O foco começa em "Cancelar": Enter/Espaço acidental não desloga.
  // Ao fechar, o foco volta ao "Sair" que abriu a confirmação (o do
  // perfil ou o do cabeçalho), como no diálogo de login; se ele já não
  // existir — saída confirmada ou sessão expirada — nada é focado.
  useEffect(() => {
    const opener = document.activeElement
    cancelRef.current?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  // Escape cancela, como o clique no fundo e como nos demais diálogos.
  // Fase de captura para nenhum elemento intermediário reter o evento.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onCancel()
      }
    }
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [onCancel])

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sign-out-confirm-title"
        aria-describedby="sign-out-confirm-description"
        className="animate-drop max-h-full w-full max-w-sm overflow-y-auto border border-line bg-paper shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-4 p-5">
          <div>
            <h2
              id="sign-out-confirm-title"
              className="font-display text-lg font-bold"
            >
              Sair da conta?
            </h2>
            <p
              id="sign-out-confirm-description"
              className="mt-1.5 text-sm leading-relaxed text-ash"
            >
              Você precisará entrar novamente para publicar e confirmar
              avisos.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              ref={cancelRef}
              type="button"
              onClick={onCancel}
              className="flex-1 border border-line px-3 py-2.5 font-display text-sm font-semibold text-ink transition-colors hover:border-cerrado hover:text-cerrado"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="flex-1 border border-terracota bg-terracota px-3 py-2.5 font-display text-sm font-semibold text-paper transition-colors hover:border-cerrado hover:bg-cerrado"
            >
              Sair da conta
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
