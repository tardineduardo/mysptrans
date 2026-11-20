#include <curl/curl.h>
#include <fstream>
#include <iostream>
#include <string>

// A libcurl chama esta função quando recebe um pedaço da resposta.
size_t receber(char *dados, size_t tamanho, size_t quantidade, void *destino)
{
    std::string *resposta = static_cast<std::string *>(destino);
    size_t bytes = tamanho * quantidade;

    resposta->append(dados, bytes);
    return bytes;
}

// Executa a chamada configurada e verifica se ela retornou HTTP 200.
bool executar(CURL *sessao)
{
    CURLcode resultado = curl_easy_perform(sessao);
    long status = 0;

    curl_easy_getinfo(sessao, CURLINFO_RESPONSE_CODE, &status);
    if (resultado != CURLE_OK || status != 200)
    {
        std::cerr << "Falha na chamada. HTTP: " << status << std::endl;
        return false;
    }
    return true;
}

int main()
{
    // 1. Ler o token.
    std::ifstream entrada("sptrans_token.txt");
    std::string token;

    if (!(entrada >> token))
    {
        std::cerr << "Não foi possível ler o token." << std::endl;
        return 1;
    }

    if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK)
        return 1;

    CURL *sessao = curl_easy_init();
    if (!sessao)
    {
        curl_global_cleanup();
        return 1;
    }

    std::string base = "https://api.olhovivo.sptrans.com.br/v2.1";
    std::string resposta;
    char *token_url = curl_easy_escape(sessao, token.c_str(), 0);

    if (!token_url)
    {
        curl_easy_cleanup(sessao);
        curl_global_cleanup();
        return 1;
    }

    std::string url = base + "/Login/Autenticar?token=" + token_url;
    curl_free(token_url);

    // 2. Autenticar. O cookie fica em memória nesta sessão.
    curl_easy_setopt(sessao, CURLOPT_COOKIEFILE, "");
    curl_easy_setopt(sessao, CURLOPT_TIMEOUT, 30L);
    curl_easy_setopt(sessao, CURLOPT_WRITEFUNCTION, receber);
    curl_easy_setopt(sessao, CURLOPT_WRITEDATA, &resposta);
    curl_easy_setopt(sessao, CURLOPT_URL, url.c_str());
    curl_easy_setopt(sessao, CURLOPT_POSTFIELDS, "");

    bool sucesso = executar(sessao);
    if (sucesso && resposta.find_first_not_of(" \t\r\n") != std::string::npos)
        resposta = resposta.substr(resposta.find_first_not_of(" \t\r\n"));
    if (sucesso)
        sucesso = resposta.find_last_not_of(" \t\r\n") == 3
            && resposta.substr(0, 4) == "true";

    // 3. Consultar as posições uma única vez.
    if (sucesso)
    {
        resposta.clear();
        url = base + "/Posicao";
        curl_easy_setopt(sessao, CURLOPT_URL, url.c_str());
        curl_easy_setopt(sessao, CURLOPT_HTTPGET, 1L);
        sucesso = executar(sessao);
    }

    curl_easy_cleanup(sessao);
    curl_global_cleanup();

    if (!sucesso)
    {
        std::cerr << "Não foi possível obter as posições." << std::endl;
        return 1;
    }

    // 4. Salvar exatamente o corpo recebido.
    std::ofstream arquivo("posicao.json", std::ios::binary);
    arquivo << resposta;
    arquivo.close();

    if (!arquivo)
    {
        std::cerr << "Erro ao salvar posicao.json." << std::endl;
        return 1;
    }

    std::cout << "Resposta salva em posicao.json." << std::endl;
    return 0;
}
