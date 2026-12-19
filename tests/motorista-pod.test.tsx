import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EnvioFotosPOD from "../src/components/motorista/EnvioFotosPOD";
import { apiFetch } from "../src/services/api";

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
    api.mockResolvedValue(resposta({ mensagem: "Foto POD enviada com sucesso." }));
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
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

    it("limita a seleção a cinco fotos e rejeita formatos não aceitos", () => {
        render(<EnvioFotosPOD viagemId={42} status="Saiu para entrega" />);
        const input = screen.getByLabelText("Selecionar fotos da entrega");
        fireEvent.change(input, {
            target: { files: Array.from({ length: 5 }, (_, indice) => foto(`foto-${indice}.jpg`)) },
        });
        expect(screen.getByText("5 de 5 fotos selecionadas. O servidor aplica o limite total por viagem.")).toBeTruthy();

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
        fireEvent.click(screen.getByRole("button", { name: "Enviar fotos da entrega" }));

        expect((await screen.findByRole("alert")).textContent).toContain("máximo de cinco fotos POD");
        expect(api).toHaveBeenCalledTimes(2);
    });
});
