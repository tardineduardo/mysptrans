// GET /Linha/BuscarLinhaSentido — uma única consulta.
#include <curl/curl.h>
#include <cerrno>
#include <ctime>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <sys/time.h>

// A libcurl entrega o corpo em partes; juntamos essas partes na string.
size_t receber(char *dados, size_t tamanho, size_t quantidade, void *destino)
{
    std::string *corpo = static_cast<std::string *>(destino);
    size_t bytes = tamanho * quantidade;
    try
    {
        corpo->append(dados, bytes);
    }
    catch (...)
    {
        return 0;
    }
    return bytes;
}

std::string codificar(CURL *sessao, const std::string &valor)
{
    char *texto = curl_easy_escape(sessao, valor.c_str(), 0);
    if (!texto)
        throw std::runtime_error("Não foi possível codificar o parâmetro.");
    std::string resultado(texto);
    curl_free(texto);
    return resultado;
}

long executar(CURL *sessao)
{
    CURLcode resultado = curl_easy_perform(sessao);
    if (resultado != CURLE_OK)
        throw std::runtime_error(curl_easy_strerror(resultado));
    long status = 0;
    curl_easy_getinfo(sessao, CURLINFO_RESPONSE_CODE, &status);
    return status;
}

bool autenticado(const std::string &corpo)
{
    std::istringstream leitura(corpo);
    std::string valor;
    std::string extra;
    return (leitura >> valor) && valor == "true" && !(leitura >> extra);
}

void salvar(const std::string &nome, const std::string &corpo)
{
    // A pasta responses é relativa à pasta em que você executa o programa.
    if (mkdir("responses", 0700) != 0 && errno != EEXIST)
        throw std::runtime_error("Não foi possível criar responses.");
    struct stat info;
    if (stat("responses", &info) != 0 || !S_ISDIR(info.st_mode))
        throw std::runtime_error("responses não é uma pasta.");

    struct timeval agora;
    if (gettimeofday(&agora, NULL) != 0)
        throw std::runtime_error("Não foi possível obter o horário.");
    time_t segundos = agora.tv_sec;
    struct tm *utc = gmtime(&segundos);
    char data[32];
    if (!utc || strftime(data, sizeof(data), "%Y%m%dT%H%M%S", utc) == 0)
        throw std::runtime_error("Não foi possível formatar o horário.");
    std::ostringstream nome_pasta;
    nome_pasta << "responses/" << nome << "_" << data
               << std::setfill('0') << std::setw(6) << agora.tv_usec << "Z";
    std::string pasta = nome_pasta.str();
    // Se já existir, aborta em vez de sobrescrever uma resposta anterior.
    if (mkdir(pasta.c_str(), 0700) != 0)
        throw std::runtime_error("Não foi possível criar a pasta da resposta.");

    std::string caminho = pasta + "/body";
    std::ofstream arquivo(caminho.c_str(), std::ios::binary);
    arquivo << corpo;
    arquivo.close();
    if (!arquivo)
        throw std::runtime_error("Não foi possível salvar o body completo.");
    std::cout << "Body salvo em " << caminho << std::endl;
}

int main()
{
    std::ifstream entrada("sptrans_token.txt");
    std::string token;
    if (!(entrada >> token))
    {
        std::cerr << "Não foi possível ler sptrans_token.txt." << std::endl;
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

    int codigo_saida = 0;
    try
    {
        const std::string base = "https://api.olhovivo.sptrans.com.br/v2.1";
        std::string corpo;
        curl_easy_setopt(sessao, CURLOPT_COOKIEFILE, "");
        curl_easy_setopt(sessao, CURLOPT_TIMEOUT, 30L);
        curl_easy_setopt(sessao, CURLOPT_WRITEFUNCTION, receber);
        curl_easy_setopt(sessao, CURLOPT_WRITEDATA, &corpo);
        curl_easy_setopt(sessao, CURLOPT_FOLLOWLOCATION, 0L);

        // Informe os parâmetros antes de chamar a API.
        std::string termosBusca;
        std::cout << "Número ou nome da linha: ";
        if (!std::getline(std::cin, termosBusca))
            throw std::runtime_error("Não foi possível ler o parâmetro.");
        if (termosBusca.empty())
            throw std::runtime_error("Parâmetro obrigatório vazio: termosBusca.");
        std::string sentido;
        std::cout << "Sentido (1 ou 2): ";
        if (!std::getline(std::cin, sentido))
            throw std::runtime_error("Não foi possível ler o parâmetro.");
        if (sentido.empty())
            throw std::runtime_error("Parâmetro obrigatório vazio: sentido.");

        // Montar o endereço desta consulta.
        std::string consulta = base + "/Linha/BuscarLinhaSentido";
        consulta += "?termosBusca=" + codificar(sessao, termosBusca);
        consulta += "&sentido=" + codificar(sessao, sentido);

        // Autenticar e manter o cookie nesta sessão.
        std::string login = base + "/Login/Autenticar?token=" + codificar(sessao, token);
        curl_easy_setopt(sessao, CURLOPT_URL, login.c_str());
        curl_easy_setopt(sessao, CURLOPT_POSTFIELDS, "");
        long status = executar(sessao);
        if (status != 200 || !autenticado(corpo))
            throw std::runtime_error("Autenticação recusada; a consulta não foi feita.");

        // Fazer exatamente um GET, sem novas tentativas.
        corpo.clear();
        curl_easy_setopt(sessao, CURLOPT_URL, consulta.c_str());
        curl_easy_setopt(sessao, CURLOPT_HTTPGET, 1L);
        status = executar(sessao);

        // Guardar o corpo recebido, inclusive vazio, null, KMZ ou erro HTTP.
        std::cout << "HTTP " << status << std::endl;
        salvar("linha_buscar_sentido.cpp", corpo);
        if (status < 200 || status >= 300)
            codigo_saida = 1;
    }
    catch (const std::exception &erro)
    {
        std::cerr << "Erro: " << erro.what() << std::endl;
        codigo_saida = 1;
    }
    curl_easy_cleanup(sessao);
    curl_global_cleanup();
    return codigo_saida;
}
