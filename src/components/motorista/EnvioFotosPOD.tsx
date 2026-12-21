import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../services/api";
import { prepararFotoPOD } from "../../services/podImage";

const LIMITE_FOTOS = 5;

type FotoSelecionada = {
    id: number;
    arquivo: File;
    url: string;
    redimensionada: boolean;
};

type Props = {
    viagemId: number;
    status: string;
    onUploaded?: () => void | Promise<void>;
};

export default function EnvioFotosPOD({ viagemId, status, onUploaded }: Props) {
    const [fotos, setFotos] = useState<FotoSelecionada[]>([]);
    const [enviando, setEnviando] = useState(false);
    const [preparando, setPreparando] = useState(false);
    const [progresso, setProgresso] = useState({ total: 0, concluidas: 0, atual: 0 });
    const [mensagem, setMensagem] = useState("");
    const [erro, setErro] = useState("");
    const inputGaleria = useRef<HTMLInputElement>(null);
    const inputCamera = useRef<HTMLInputElement>(null);
    const fotosRef = useRef<FotoSelecionada[]>([]);
    const proximoId = useRef(0);
    const envioEmAndamento = useRef(false);
    const statusPermitido = status === "Saiu para entrega";

    useEffect(() => () => {
        fotosRef.current.forEach((foto) => URL.revokeObjectURL(foto.url));
    }, []);

    function atualizarFotos(novasFotos: FotoSelecionada[]) {
        fotosRef.current = novasFotos;
        setFotos(novasFotos);
    }

    async function selecionarFotos(lista: FileList | null) {
        if (!lista?.length) return;
        setErro("");
        setMensagem("");

        const escolhidas = Array.from(lista);
        const invalidas = escolhidas.filter((arquivo) => {
            const extensao = arquivo.name.split(".").pop()?.toLowerCase();
            return !["jpg", "jpeg", "png"].includes(extensao ?? "")
                || !["image/jpeg", "image/png"].includes(arquivo.type);
        });

        if (invalidas.length) {
            setErro("Selecione imagens JPEG ou PNG.");
            return;
        }

        if (fotosRef.current.length + escolhidas.length > LIMITE_FOTOS) {
            setErro("É possível selecionar no máximo cinco fotos por envio.");
            return;
        }

        setPreparando(true);
        const novas: FotoSelecionada[] = [];
        try {
            for (const arquivo of escolhidas) {
                const preparada = await prepararFotoPOD(arquivo);
                novas.push({
                    id: proximoId.current++,
                    arquivo: preparada.arquivo,
                    url: URL.createObjectURL(preparada.arquivo),
                    redimensionada: preparada.redimensionada,
                });
            }
            atualizarFotos([...fotosRef.current, ...novas]);
            if (novas.some((foto) => foto.redimensionada)) {
                setMensagem("Imagens grandes foram ajustadas para o envio, mantendo o enquadramento.");
            }
        } catch (falha) {
            novas.forEach((foto) => URL.revokeObjectURL(foto.url));
            setErro(falha instanceof Error ? falha.message : "Não foi possível preparar as imagens.");
        } finally {
            setPreparando(false);
        }
    }

    function removerFoto(id: number) {
        const removida = fotosRef.current.find((foto) => foto.id === id);
        if (removida) URL.revokeObjectURL(removida.url);
        atualizarFotos(fotosRef.current.filter((foto) => foto.id !== id));
    }

    async function enviarFotos() {
        if (
            envioEmAndamento.current
            || preparando
            || !statusPermitido
            || fotosRef.current.length === 0
        ) return;

        envioEmAndamento.current = true;
        setEnviando(true);
        setErro("");
        setMensagem("");
        const lote = fotosRef.current;
        let concluidas = 0;
        setProgresso({ total: lote.length, concluidas: 0, atual: 1 });

        try {
            for (const [indice, foto] of lote.entries()) {
                setProgresso({ total: lote.length, concluidas, atual: indice + 1 });
                const dados = new FormData();
                dados.append("arquivo", foto.arquivo);

                const resposta = await apiFetch(
                    `/api/motorista/minhas-viagens/${viagemId}/pod/fotos`,
                    { method: "POST", body: dados },
                );
                const corpo = await resposta.json().catch(() => null);
                if (!resposta.ok) {
                    throw new Error(corpo?.erro || "Não foi possível enviar a foto POD.");
                }

                concluidas += 1;
                URL.revokeObjectURL(foto.url);
                atualizarFotos(lote.slice(concluidas));
                setProgresso({ total: lote.length, concluidas, atual: Math.min(concluidas + 1, lote.length) });
            }

            await onUploaded?.();
            setMensagem(`${concluidas} ${concluidas === 1 ? "foto enviada" : "fotos enviadas"} com sucesso.`);
        } catch (falha) {
            try {
                await onUploaded?.();
            } catch {
                // Keep the upload result visible even if refreshing the list fails.
            }
            setErro(falha instanceof Error
                ? `${falha.message} ${concluidas > 0 ? `${concluidas} foto(s) foram enviadas; confira a lista antes de reenviar.` : "Confira a lista antes de reenviar para evitar duplicação."}`
                : "Não foi possível confirmar o envio. Confira a lista antes de reenviar para evitar duplicação.");
        } finally {
            envioEmAndamento.current = false;
            setEnviando(false);
        }
    }

    return (
        <section className="motorista-fotos-ocorrencia motorista-pod" aria-labelledby="motorista-pod-titulo">
            <h2 id="motorista-pod-titulo">Fotos da entrega</h2>
            <p>Envio opcional. Você pode selecionar fotos ou capturá-las com a câmera do celular.</p>

            {!statusPermitido ? (
                <p aria-live="polite">O envio de fotos fica disponível quando a viagem estiver em “Saiu para entrega”.</p>
            ) : (
                <>
                    <div className="motorista-pod-acoes">
                        <button type="button" className="btn-nova-carga" onClick={() => inputGaleria.current?.click()} disabled={enviando || preparando}>
                            Selecionar fotos
                        </button>
                        <button type="button" className="btn-nova-carga" onClick={() => inputCamera.current?.click()} disabled={enviando || preparando}>
                            Abrir câmera
                        </button>
                    </div>
                    <input
                        ref={inputGaleria}
                        className="motorista-pod-input"
                        type="file"
                        accept="image/jpeg,image/png"
                        multiple
                        disabled={enviando || preparando}
                        aria-label="Selecionar fotos da entrega"
                        onChange={(evento) => {
                            selecionarFotos(evento.target.files);
                            evento.target.value = "";
                        }}
                    />
                    <input
                        ref={inputCamera}
                        className="motorista-pod-input"
                        type="file"
                        accept="image/jpeg,image/png"
                        capture="environment"
                        disabled={enviando || preparando}
                        aria-label="Capturar foto da entrega"
                        onChange={(evento) => {
                            selecionarFotos(evento.target.files);
                            evento.target.value = "";
                        }}
                    />
                    <p aria-live="polite">{preparando ? "Preparando imagens para manter a qualidade e respeitar os limites do servidor..." : `${fotos.length} de ${LIMITE_FOTOS} fotos selecionadas. O servidor aplica o limite total por viagem.`}</p>
                    {fotos.length > 0 && (
                        <ul className="motorista-fotos-lista">
                            {fotos.map((foto) => (
                                <li key={foto.id}>
                                    <img src={foto.url} alt={`Prévia da foto da entrega ${String(fotos.indexOf(foto) + 1).padStart(2, "0")}`} />
                                    <span>Foto da entrega {String(fotos.indexOf(foto) + 1).padStart(2, "0")}</span>
                                    <button type="button" onClick={() => removerFoto(foto.id)} disabled={enviando || preparando} aria-label={`Remover foto da entrega ${String(fotos.indexOf(foto) + 1).padStart(2, "0")}`}>
                                        Remover
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                    {fotos.length > 0 && (
                        <button type="button" className="btn-nova-carga" onClick={() => void enviarFotos()} disabled={enviando || preparando || !statusPermitido}>
                            {enviando ? `Enviando foto ${progresso.atual} de ${progresso.total}...` : "Enviar fotos da entrega"}
                        </button>
                    )}
                    {enviando && (
                        <div className="motorista-pod-progresso">
                            <progress value={progresso.concluidas} max={progresso.total} aria-label="Progresso do envio das fotos POD" />
                            <span>{progresso.concluidas} de {progresso.total} fotos enviadas</span>
                        </div>
                    )}
                    {erro && <p role="alert">{erro}</p>}
                    {mensagem && <p role="status">{mensagem}</p>}
                </>
            )}
        </section>
    );
}
