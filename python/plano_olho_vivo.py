"""Alvos da experiência de uma hora. A agenda se repete a cada quatro ciclos."""
import re
import unicodedata
from dataclasses import dataclass, field

from sptrans_endpoints import KMZ_PATHS, companies, code

# Referências do acervo local de novembro. A busca de linha tem precedência.
# Os pares são (cl, cp) por sentido 1 e 2, não IDs de itinerários.
ALVOS = {
    "701A-10": ((689, 380003745), (33457, 630014982)),
    "1018-10": ((832, 830004022), (33600, 710000610)),
    "6022-10": ((1207, 4203641), (33975, 4203874)),
}
TERMOS = ("Rei Alberto", "Santana", "Isabel de Oliveira")
NOMES = {
    "701A-10": ("SAMBAIBA",),
    "1018-10": ("NORTEBUS",),
    "6022-10": ("SANCETUR", "SANTACECILIATURISMO", "TRANSWOL", "SPTRANS", "SAOPAULOTRANSPORTE"),
}
LOGIN = "/Login/Autenticar"
GERAL = "/Posicao"
GARAGEM = "/Posicao/Garagem"
LINHA = "/Posicao/Linha"


def normalizar(nome):
    return re.sub("[^A-Z0-9]", "", unicodedata.normalize("NFKD", str(nome).upper()))


@dataclass
class Tarefa:
    endpoint: str
    params: dict = field(default_factory=dict)
    linha: str = ""
    sentido: int = 0
    pendencia: str = ""


def cadastro_linha(linha):
    return Tarefa("/Linha/Buscar", {"termosBusca": linha.split("-")[0]}, linha)


class Plano:
    def __init__(self, empresas=None):
        self.fixas = empresas or {}
        self.empresas = {l: list(self.fixas.get(l, [])) for l in ALVOS}
        self.catalogo = {}
        self.corredor = None
        self.refs = {l: [{"cl": cl, "cp": cp, "fonte": "acervo"} for cl, cp in pares]
                     for l, pares in ALVOS.items()}

    def atualizar(self, tarefa, obj):
        """Um catálogo vazio/defeituoso não apaga códigos já conhecidos."""
        if tarefa.endpoint == "/Empresa":
            try:
                entradas = companies(obj)
            except (ValueError, TypeError):
                return
            if not entradas:
                return
            self.catalogo = {int(e["c"]): str(e.get("n") or "") for e in entradas}
            for linha, nomes in NOMES.items():
                if linha in self.fixas:
                    continue
                ids = sorted(c for c, nome in self.catalogo.items()
                             if any(t in normalizar(nome) for t in nomes))
                if ids:
                    self.empresas[linha] = ids
        elif tarefa.endpoint == "/Corredor" and isinstance(obj, list):
            opcoes = [(int(r["cc"]), str(r.get("nc", ""))) for r in obj
                      if isinstance(r, dict) and code(r.get("cc")) is not None]
            if opcoes:
                self.corredor = min(opcoes, key=lambda r: ("MBOIMIRIM" not in normalizar(r[1]), r[0]))
        elif tarefa.endpoint == "/Linha/Buscar" and isinstance(obj, list):
            for sl in (1, 2):
                ids = {int(r["cl"]) for r in obj if isinstance(r, dict)
                       and code(r.get("cl")) is not None and code(r.get("sl")) == str(sl)
                       and f"{r.get('lt')}-{r.get('tl')}".upper() == tarefa.linha}
                if len(ids) == 1:
                    self.refs[tarefa.linha][sl-1].update(cl=ids.pop(), fonte="Linha/Buscar")

    def contexto(self):
        return dict(linhas=self.refs, empresas_candidatas=self.empresas, manuais=self.fixas,
                    nomes_empresas=self.catalogo, corredor=self.corredor)

    def inicio(self):
        return [Tarefa("/Empresa"), Tarefa("/Corredor")] + [cadastro_linha(l) for l in ALVOS]

    def ciclo(self, indice):
        """Base zero. Agrupa posições, alterna previsões e distribui catálogos e KMZ."""
        tarefas = [Tarefa(GERAL)]
        vistos = set()
        for linha, ids in self.empresas.items():
            if not ids:
                tarefas.append(Tarefa(GARAGEM, {}, linha, pendencia="sem_empresa"))
            for c in ids:
                if c not in vistos:
                    tarefas.append(Tarefa(GARAGEM, {"codigoEmpresa": c}))
                    vistos.add(c)
        lentas = self.inicio()
        for linha, refs in self.refs.items():
            for sl, ref in enumerate(refs, 1):
                cl = {"codigoLinha": ref["cl"]}
                tarefas.append(Tarefa(LINHA, cl, linha, sl))
                lentas.append(Tarefa("/Linha/BuscarLinhaSentido",
                                      {"termosBusca": linha.split("-")[0], "sentido": sl}, linha, sl))
                lentas.append(Tarefa("/Parada/BuscarParadasPorLinha", cl, linha, sl))
                for c in self.empresas[linha]:
                    lentas.append(Tarefa(GARAGEM, dict(cl, codigoEmpresa=c), linha, sl))
        # Três consultas de previsão pelo mesmo par linha/parada na mesma janela.
        sl = 1 + indice % 2
        for linha, refs in self.refs.items():
            ref = refs[sl-1]
            cl, cp = {"codigoLinha": ref["cl"]}, {"codigoParada": ref["cp"]}
            tarefas.extend([Tarefa("/Previsao/Linha", cl, linha, sl),
                            Tarefa("/Previsao", {**cl, **cp}, linha, sl),
                            Tarefa("/Previsao/Parada", cp, linha, sl)])
        lentas.extend(Tarefa("/Parada/Buscar", {"termosBusca": t}) for t in TERMOS)
        por_corredor = "/Parada/BuscarParadasPorCorredor"
        if self.corredor:
            lentas.append(Tarefa(por_corredor, {"codigoCorredor": self.corredor[0]}))
        else:
            lentas.append(Tarefa(por_corredor, pendencia="sem_corredor"))
        lentas.extend(Tarefa(ep) for ep in KMZ_PATHS)
        return tarefas + lentas[indice % 4::4]
