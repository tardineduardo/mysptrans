// POST /Login/Autenticar: uma consulta e um arquivo body.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

async function main(): Promise<void>
{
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
    // Este exemplo salva somente a resposta do POST de autenticação.
    const resposta = login;
    const corpo = new Uint8Array(await resposta.arrayBuffer());

    // Uma pasta nova em responses, relativa à pasta de execução.
    const nome = basename(process.argv[1]);
    const timestamp = new Date().toISOString().replace(/[-:.]/g, "");
    const pasta = join("responses", `${nome}_${timestamp}`);
    mkdirSync("responses", { recursive: true });
    mkdirSync(pasta);
    writeFileSync(join(pasta, "body"), corpo);

    console.log(`HTTP ${resposta.status} | ${corpo.length} bytes | ${pasta}/body`);
    if (!resposta.ok || new TextDecoder().decode(corpo).trim() !== "true")
    {
        process.exitCode = 1;
    }
}

main().catch((erro: Error) =>
{
    console.error(erro.message);
    process.exitCode = 1;
});
