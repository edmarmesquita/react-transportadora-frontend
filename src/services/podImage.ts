export const LIMITE_BYTES_POD = 10 * 1024 * 1024;
export const LIMITE_PIXELS_POD = 8_000_000;

export type FotoPODPreparada = {
    arquivo: File;
    redimensionada: boolean;
};

type ImagemDecodificada = {
    fonte: CanvasImageSource;
    largura: number;
    altura: number;
    liberar: () => void;
};

async function decodificarImagem(arquivo: File): Promise<ImagemDecodificada> {
    if (typeof createImageBitmap === "function") {
        // A orientação EXIF é aplicada pelo navegador ao criar o bitmap.
        const bitmap = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
        return {
            fonte: bitmap,
            largura: bitmap.width,
            altura: bitmap.height,
            liberar: () => bitmap.close(),
        };
    }

    const url = URL.createObjectURL(arquivo);
    const imagem = new Image();
    imagem.src = url;
    try {
        await imagem.decode();
    } catch (erro) {
        URL.revokeObjectURL(url);
        throw erro;
    }
    return {
        fonte: imagem,
        largura: imagem.naturalWidth,
        altura: imagem.naturalHeight,
        liberar: () => URL.revokeObjectURL(url),
    };
}

function criarBlob(canvas: HTMLCanvasElement, qualidade: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error("Não foi possível preparar esta imagem no celular."));
        }, "image/jpeg", qualidade);
    });
}

function nomeJPEG(nome: string) {
    const semExtensao = nome.replace(/\.[^.]*$/, "");
    return `${semExtensao || "foto-da-entrega"}.jpg`;
}

export async function prepararFotoPOD(arquivo: File): Promise<FotoPODPreparada> {
    const extensao = arquivo.name.split(".").pop()?.toLowerCase();
    const mimeValido = (extensao === "jpg" || extensao === "jpeg") && arquivo.type === "image/jpeg"
        || extensao === "png" && arquivo.type === "image/png";
    if (!mimeValido) throw new Error("Selecione uma imagem JPEG ou PNG.");

    let imagem: ImagemDecodificada;
    try {
        imagem = await decodificarImagem(arquivo);
    } catch {
        throw new Error("Não foi possível abrir esta imagem. Tente selecioná-la novamente.");
    }

    try {
        const { largura, altura } = imagem;
        const pixels = largura * altura;
        if (!largura || !altura || !Number.isFinite(pixels)) {
            throw new Error("As dimensões desta imagem são inválidas.");
        }
        if (arquivo.size <= LIMITE_BYTES_POD && pixels <= LIMITE_PIXELS_POD) {
            return { arquivo, redimensionada: false };
        }

        let escala = Math.min(1, Math.sqrt(LIMITE_PIXELS_POD / pixels));
        const canvas = document.createElement("canvas");
        const contexto = canvas.getContext("2d");
        if (!contexto) throw new Error("Não foi possível preparar esta imagem no celular.");

        for (let tentativa = 0; tentativa < 24; tentativa += 1) {
            canvas.width = Math.max(1, Math.floor(largura * escala));
            canvas.height = Math.max(1, Math.floor(altura * escala));
            // Fundo branco mantém legíveis imagens PNG com transparência ao converter para JPEG.
            contexto.fillStyle = "#fff";
            contexto.fillRect(0, 0, canvas.width, canvas.height);
            contexto.drawImage(imagem.fonte, 0, 0, canvas.width, canvas.height);

            for (const qualidade of [0.92, 0.88, 0.84, 0.8, 0.76]) {
                const blob = await criarBlob(canvas, qualidade);
                if (blob.size <= LIMITE_BYTES_POD) {
                    return {
                        arquivo: new File([blob], nomeJPEG(arquivo.name), {
                            type: "image/jpeg",
                            lastModified: arquivo.lastModified,
                        }),
                        redimensionada: true,
                    };
                }
            }

            escala *= 0.85;
        }

        throw new Error("Esta imagem continua acima do limite após a redução. Tente uma foto com resolução menor.");
    } finally {
        imagem.liberar();
    }
}
