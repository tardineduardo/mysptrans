#!/usr/bin/env bash
# Acrescenta a hora de São Paulo às pastas de coleta antigas. Requer GNU date e mv.
# Uso: bash renomear_pastas.sh [--dry-run]

if (( $# > 1 )) || [[ $# == 1 && $1 != --dry-run ]]; then
    printf 'Uso: %s [--dry-run]\n' "${0##*/}" >&2
    exit 2
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")" || exit 1
shopt -s nullglob dotglob
padrao='([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})[0-9]{0,6}Z$'
status=0

for pasta in *; do
    [[ -d $pasta && ! -L $pasta && $pasta =~ $padrao ]] || continue

    utc="${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]}T${BASH_REMATCH[4]}:${BASH_REMATCH[5]}:${BASH_REMATCH[6]}Z"
    if ! hora_local=$(TZ=America/Sao_Paulo date --date="$utc" '+%Y-%m-%d_%H-%M-%S'); then
        printf 'Timestamp inválido em %s\n' "$pasta" >&2
        status=1
        continue
    fi

    destino="${pasta}_${hora_local}"
    if [[ -e $destino || -L $destino ]]; then
        printf 'Destino já existe: %s\n' "$destino" >&2
        status=1
        continue
    fi

    if [[ ${1:-} != --dry-run ]]; then
        if ! mv -nT -- "$pasta" "$destino" || [[ -d $pasta ]]; then
            printf 'Não foi possível renomear %s\n' "$pasta" >&2
            status=1
            continue
        fi
    fi
    printf '%s -> %s\n' "$pasta" "$destino"
done

exit "$status"
