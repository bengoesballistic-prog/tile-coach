/**
 * The best way to give every row at most one column and every column at most one row. `gain` holds the worth of each
 * pair, row by row; a row may also stay alone, which is worth `alone`. Returns the column of each row, or -1.
 */
export function assign(gain: Float64Array | Float32Array, rows: number, columns: number, alone: number): Int16Array {
  const columnOf = new Int16Array(rows).fill(-1);
  const rowOf = new Int16Array(columns).fill(-1);
  // Prices keep the search short: a column costs what the row that holds it would lose.
  const price = new Float64Array(columns);
  const worth = new Float64Array(rows);
  const best = new Float64Array(columns);
  const from = new Int16Array(columns);
  const done = new Uint8Array(columns);
  for (let start = 0; start < rows; start++) {
    best.fill(Infinity);
    done.fill(0);
    let row = start;
    let spent = 0;
    worth[start] = alone;
    for (let c = 0; c < columns; c++) worth[start] = Math.max(worth[start]!, gain[start * columns + c]! - price[c]!);
    // Where the shortest path so far ends with a row staying alone.
    let quit = Infinity;
    let quitter = -1;
    let end = -1;
    for (;;) {
      const leave = spent + worth[row]! - alone;
      if (leave < quit) [quit, quitter] = [leave, row];
      let next = -1;
      let least = quit;
      for (let c = 0; c < columns; c++) {
        if (done[c]) continue;
        const cost = spent + worth[row]! - (gain[row * columns + c]! - price[c]!);
        if (cost < best[c]!) {
          best[c] = cost;
          from[c] = row;
        }
        if (best[c]! < least) [least, next] = [best[c]!, c];
      }
      if (next < 0) break;
      spent = least;
      done[next] = 1;
      if (rowOf[next]! < 0) {
        end = next;
        break;
      }
      row = rowOf[next]!;
    }
    const total = end < 0 ? quit : spent;
    for (let c = 0; c < columns; c++) {
      if (!done[c] || c === end) continue;
      worth[rowOf[c]!]! -= total - best[c]!;
      price[c]! += total - best[c]!;
    }
    worth[start]! -= total;
    // Walk back and hand every column on to the row that wants it more.
    let column = end;
    if (end < 0) {
      if (quitter === start) continue;
      column = columnOf[quitter]!;
      columnOf[quitter] = -1;
    }
    while (column >= 0) {
      const taker = from[column]!;
      const freed = columnOf[taker]!;
      columnOf[taker] = column;
      rowOf[column] = taker;
      if (taker === start) break;
      column = freed;
    }
  }
  return columnOf;
}

/** The best way to pair rows with columns that keeps both in their order. Leaving a row out costs the same as in `assign`. */
export function assignInOrder(gain: ArrayLike<number>, rows: number, cols: number, none: number): {total: number; colOf: Int16Array} {
  const width = cols + 1;
  const best = new Float64Array((rows + 1) * width);
  for (let i = 1; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      const left = best[(i - 1) * width + j]! + none;
      best[i * width + j] = j === 0 ? left : Math.max(left, best[i * width + j - 1]!, best[(i - 1) * width + j - 1]! + gain[(i - 1) * cols + j - 1]!);
    }
  }
  const colOf = new Int16Array(rows).fill(-1);
  for (let i = rows, j = cols; i > 0;) {
    const here = best[i * width + j]!;
    if (j > 0 && here === best[i * width + j - 1]!) j--;
    else if (here === best[(i - 1) * width + j]! + none) i--;
    else colOf[--i] = --j;
  }
  return {total: best[rows * width + cols]!, colOf};
}
