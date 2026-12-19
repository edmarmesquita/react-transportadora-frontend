import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EnvioFotosPOD from "../src/components/motorista/EnvioFotosPOD";
import { apiFetch } from "../src/services/api";
import { LIMITE_BYTES_POD, LIMITE_PIXELS_POD } from "../src/services/podImage";

vi.mock("../src/services/api", () => ({ apiFetch: vi.fn() }));

const api = vi.mocked(apiFetch);
const createObjectURLOriginal = URL.createObjectURL;
const revokeObjectURLOriginal = URL.revokeObjectURL;

function resposta(dados: unknown, status = 201) {
    return new Response(JSON.stringify(dados), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

function foto(nome: string) {
    return new File(["imagem fictícia"], nome, { type: "image/jpeg" });
}

beforeEach(() => {
    let proximoPreview = 0;
    Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: vi.fn(() => `blob:pod-${++proximoPreview}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        value: vi.fn(),
    });
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 100, height: 50, close: vi.fn() })));
    api.mockResolvedValue(resposta({ mensagem: "Foto POD enviada com sucesso." }));
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: createObjectURLOriginal,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        value: revokeObjectURLOriginal,
    });
});

describe("integração motorista-POD", () => {
    it("permite escolher várias fotos ou abrir a câmera traseira no status permitido", () => {
        render(<EnvioFotosPOD viagemId={42} status="Saiu para entrega" />);

        const galeria = screen.getByLabelText("Selecionar fotos da entrega") as HTMLInputElement;
        const camera = screen.getByLabelText("Capturar foto da entrega") as HTMLInputElement;
        expect(galeria.accept).toBe("image/jpeg,image/png");
        expect(galeria.multiple).toBe(true);
        expect(camera.getAttribute("capture")).toBe("environment");
        expect(screen.getByRole("button", { name: "Selecionar fotos" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Enviar fotos da entrega" })).toBeNull();
    });

    it("não disponibiliza envio fora de Saiu para entrega", () => {
        render(<EnvioFotosPOD viagemId={42} status="Em trânsito" />);

        expect(screen.getByText(/Saiu para entrega/)).toBeTruthy();
        expect(screen.queryByLabelText("Selecionar fotos da entrega")).toBeNull();
        expect(api).not.toHaveBeenCalled();
    });

    it("limita a seleção a cinco fotos e rejeita formatos não aceitos", async () => {
        render(<EnvioFotosPOD viagemId={42} status="Saiu para entrega" />);
        const input = screen.getByLabelText("Selecionar fotos da entrega");
        fireEvent.change(input, {
            target: { files: Array.from({ length: 5 }, (_, indice) => foto(`foto-${indice}.jpg`)) },
        });
        expect(await screen.findByText("5 de 5 fotos selecionadas. O servidor aplica o limite total por viagem.")).toBeTruthy();

        fireEvent.change(input, { target: { files: [foto("sexta.jpg")] } });
        expect(screen.getByRole("alert").textContent).toContain("no máximo cinco fotos");
        expect(api).not.toHaveBeenCalled();

        fireEvent.change(input, {
            target: { files: [new File(["documento"], "documento.pdf", { type: "application/pdf" })] },
        });
        expect(screen.getByRole("alert").textContent).toContain("JPEG ou PNG");
    });

    it("envia cada foto no campo arquivo, um POST por vez, e atualiza a lista", async () => {
        const atualizarLista = vi.fn();
        render(<EnvioFotosPOD viagemId={42} status="Saiu para entrega" onUploaded={atualizarLista} />);
        fireEvent.change(screen.getByLabelText("Selecionar fotos da entrega"), {
            target: { files: [foto("entrega-1.jpg"), foto("entrega-2.jpg")] },
        });
        await screen.findByText("2 de 5 fotos selecionadas. O servidor aplica o limite total por viagem.");

        fireEvent.click(screen.getByRole("button", { name: "Enviar fotos da entrega" }));

        await screen.findByRole("status");
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        expect(api.mock.calls.map(([endpoint]) => endpoint)).toEqual([
            "/api/motorista/minhas-viagens/42/pod/fotos",
            "/api/motorista/minhas-viagens/42/pod/fotos",
        ]);
        for (const [, options] of api.mock.calls) {
            expect(options?.method).toBe("POST");
            const body = options?.body as FormData;
            expect(body.getAll("arquivo")).toHaveLength(1);
            expect(body.get("tipo_arquivo")).toBeNull();
        }
        expect(await screen.findByText("2 fotos enviadas com sucesso.")).toBeTruthy();
        expect(atualizarLista).toHaveBeenCalledTimes(1);
    });

    it("mostra o progresso enquanto o backend processa a foto", async () => {
        let concluirEnvio!: (response: Response) => void;
        api.mockImplementationOnce(() => new Promise((resolve) => { concluirEnvio = resolve; }));
        render(<EnvioFotosPOD viagemId={9} status="Saiu para entrega" />);
        fireEvent.change(screen.getByLabelText("Selecionar fotos da entrega"), {
            target: { files: [foto("progresso.jpg")] },
        });
        await screen.findByText("1 de 5 fotos selecionadas. O servidor aplica o limite total por viagem.");
        fireEvent.click(screen.getByRole("button", { name: "Enviar fotos da entrega" }));

        expect(await screen.findByText("Enviando foto 1 de 1...")).toBeTruthy();
        expect(screen.getByText("0 de 1 fotos enviadas")).toBeTruthy();
        concluirEnvio(resposta({ mensagem: "ok" }));
        expect(await screen.findByText("1 foto enviada com sucesso.")).toBeTruthy();
    });

    it("mostra erros retornados pelo backend e interrompe o lote", async () => {
        api.mockResolvedValueOnce(resposta({ mensagem: "ok" }))
            .mockResolvedValueOnce(resposta({ erro: "Esta viagem já possui o máximo de cinco fotos POD." }, 409));
        render(<EnvioFotosPOD viagemId={9} status="Saiu para entrega" />);
        fireEvent.change(screen.getByLabelText("Selecionar fotos da entrega"), {
            target: { files: [foto("uma.jpg"), foto("duas.jpg")] },
        });
        await screen.findByText("2 de 5 fotos selecionadas. O servidor aplica o limite total por viagem.");
        fireEvent.click(screen.getByRole("button", { name: "Enviar fotos da entrega" }));

        expect((await screen.findByRole("alert")).textContent).toContain("máximo de cinco fotos POD");
        expect(api).toHaveBeenCalledTimes(2);
    });

    it("reduz imagens que excedem bytes ou pixels sem cortar e mantém o nome com extensão compatível", async () => {
        const bitmap = { width: 4000, height: 3000, close: vi.fn() };
        const decodificar = vi.fn(async () => bitmap);
        vi.stubGlobal("createImageBitmap", decodificar);
        const desenho = { fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: "" };
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(desenho as unknown as CanvasRenderingContext2D);
        const tamanhosCanvas: number[][] = [];
        vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
            tamanhosCanvas.push([this.width, this.height]);
            callback(new Blob(["foto comprimida"], { type: "image/jpeg" }));
        });

        render(<EnvioFotosPOD viagemId={42} status="Saiu para entrega" />);
        const original = new File([new Uint8Array(LIMITE_BYTES_POD + 1)], "recibo original.jpeg", { type: "image/jpeg" });
        fireEvent.change(screen.getByLabelText("Selecionar fotos da entrega"), { target: { files: [original] } });

        expect(await screen.findByText("Imagens grandes foram ajustadas para o envio, mantendo o enquadramento.")).toBeTruthy();
        expect(screen.getByText("Foto da entrega 01")).toBeTruthy();
        expect(bitmap.close).toHaveBeenCalledOnce();
        expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalled();
        const [largura, altura] = tamanhosCanvas[0];
        expect(largura * altura).toBeLessThanOrEqual(LIMITE_PIXELS_POD);
        expect(largura / altura).toBeCloseTo(4 / 3, 2);

        fireEvent.click(screen.getByRole("button", { name: "Enviar fotos da entrega" }));
        await screen.findByText("1 foto enviada com sucesso.");
        const enviado = (api.mock.calls[0][1]?.body as FormData).get("arquivo") as File;
        expect(enviado.type).toBe("image/jpeg");
        expect(enviado.name).toBe("recibo original.jpg");
        expect(enviado.size).toBeLessThanOrEqual(LIMITE_BYTES_POD);
    });

    it("não reprocessa imagens dentro dos limites do backend", async () => {
        const decodificar = vi.mocked(createImageBitmap);
        const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob");
        render(<EnvioFotosPOD viagemId={42} status="Saiu para entrega" />);
        const arquivo = foto("documento-legivel.jpg");
        fireEvent.change(screen.getByLabelText("Selecionar fotos da entrega"), { target: { files: [arquivo] } });
        expect(await screen.findByText("1 de 5 fotos selecionadas. O servidor aplica o limite total por viagem.")).toBeTruthy();
        expect(decodificar).toHaveBeenCalledWith(arquivo, { imageOrientation: "from-image" });
        expect(toBlob).not.toHaveBeenCalled();
    });
});
