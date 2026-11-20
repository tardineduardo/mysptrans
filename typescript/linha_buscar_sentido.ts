// GET /Linha/BuscarLinhaSentido: uma consulta e um arquivo body.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

async function main(): Promise<void>
{
    // Parâmetros recebidos na linha de comando, na ordem indicada.
    const termosBusca = (process.argv[2] ?? "").trim();
    if (!termosBusca)
    {
        throw new Error("Uso: node typescript/linha_buscar_sentido.ts <termosBusca> <sentido>");
    }
    const sentido = (process.argv[3] ?? "").trim();
    if (!sentido)
    {
        throw new Error("Uso: node typescript/linha_buscar_sentido.ts <termosBusca> <sentido>");
    }
    const parametros = new URLSearchParams();
    parametros.set("termosBusca", termosBusca);
    parametros.set("sentido", sentido);

    // Execute na raiz do projeto, onde está sptrans_token.txt.
    const token = readFileSync("sptrans_token.txt", "utf8").trim();
    const base = "https://api.olhovivo.sptrans.com.br/v2.1";
    if (!token)
    {
        throw new Error("O arquivo sptrans_token.txt está vazio.");
    }

    // Autenticar uma única vez, sem seguir redirecionamentos.
    const login = await fetch(
        base + "/Login/Autenticar?token=" + encodeURIComponent(token),
        {
            method: "POST",
            redirect: "manual",
            signal: AbortSignal.timeout(30_000),
        },
    );
    const resultadoLogin = await login.text();
    if (login.status !== 200 || resultadoLogin.trim() !== "true")
    {
        throw new Error(`Autenticação recusada: HTTP ${login.status}.`);
    }

    // Reutilizar os cookies de login na consulta de dados.
    const cookies = login.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";")[0])
        .join("; ");

    const resposta = await fetch(base + "/Linha/BuscarLinhaSentido" + "?" + parametros.toString(),
    {
        headers: { Cookie: cookies },
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
    });
    const corpo = new Uint8Array(await resposta.arrayBuffer());

    // Uma pasta nova em responses, relativa à pasta de execução.
    const nome = basename(process.argv[1]);
    const timestamp = new Date().toISOString().replace(/[-:.]/g, "");
    const pasta = join("responses", `${nome}_${timestamp}`);
    mkdirSync("responses", { recursive: true });
    mkdirSync(pasta);
    writeFileSync(join(pasta, "body"), corpo);

    console.log(`HTTP ${resposta.status} | ${corpo.length} bytes | ${pasta}/body`);
    if (!resposta.ok)
    {
        process.exitCode = 1;
    }
}

main().catch((erro: Error) =>
{
    console.error(erro.message);
    process.exitCode = 1;
});
