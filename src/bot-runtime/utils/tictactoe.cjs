class TicTacToe {
  constructor(playerX = 'x', playerO = 'o') {
    this.playerX = playerX;
    this.playerO = playerO;
    this._currentTurn = false;
    this._x = 0;
    this._o = 0;
    this.turns = 0;
  }

  get board() {
    return this._x | this._o;
  }

  get currentTurn() {
    return this._currentTurn ? this.playerO : this.playerX;
  }

  get enemyTurn() {
    return this._currentTurn ? this.playerX : this.playerO;
  }

  static check(state) {
    const wins = [7, 56, 448, 73, 146, 292, 273, 84];
    for (const w of wins) {
      if ((state & w) === w) return true;
    }
    return false;
  }

  get winner() {
    if (TicTacToe.check(this._x)) return this.playerX;
    if (TicTacToe.check(this._o)) return this.playerO;
    return false;
  }

  turn(player = 0, pos = -1) {
    if (this.board === 511 || pos < 0 || pos > 8) return -3;
    const bit = 1 << pos;
    if (this.board & bit) return 0;
    const p = this._currentTurn ? 1 : 0;
    if (player !== p) return -1;
    if (player === 0) this._x |= bit;
    else this._o |= bit;
    this._currentTurn = !this._currentTurn;
    this.turns++;
    return 1;
  }

  render() {
    const out = [];
    for (let i = 0; i < 9; i++) {
      const bit = 1 << i;
      if (this._x & bit) out.push('X');
      else if (this._o & bit) out.push('O');
      else out.push(String(i + 1));
    }
    return out;
  }
}

module.exports = TicTacToe;
