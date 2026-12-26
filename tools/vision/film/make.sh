#!/bin/bash
# Makes the filmed hands: scripts, truth, glances, then pictures from coarse to fine. Everything can be stopped and started
# again; what is there already is kept. A script is only written once, because another coach would play another hand.
#   tools/vision/film/make.sh <folder> truth [film ...]    script.json, truth.json and glances-<film>.json: a minute per film
#   tools/vision/film/make.sh <folder> draw [film ...]     pictures: every 8th of every film, then every 4th, 2nd, and the rest
# To start afresh, delete <folder>/<film>.
set -e
here=$(cd "$(dirname "$0")" && pwd)
python=${PYTHON:-python3}
folder=$1; what=$2; shift 2
films=${*:-$(node -e "import('$here/films.ts').then(({FILMS}) => console.log(FILMS.map(film => film.name).join(' ')))")}
if [ "$what" = truth ]; then
  for film in $films; do
    [ -e "$folder/$film/script.json" ] || node "$here/script.ts" "$folder" "$film"
    [ "$folder/$film/truth.json" -nt "$folder/$film/script.json" ] && [ "$folder/$film/truth.json" -nt "$here/world.py" ] || "$python" "$here/film.py" "$folder/$film"
    node "$here/glances.ts" "$folder" "$film"
  done
else
  for step in 8 4 2 1; do
    for film in $films; do
      [ -e "$folder/$film/truth.json" ] && "$python" "$here/film.py" "$folder/$film" --draw $step
    done
  done
fi
