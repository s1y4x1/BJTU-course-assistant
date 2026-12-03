// Portal DES cipher restored from the original obfuscated implementation.
var y = "JyD@2026";
var w = "Ve5.4Sec";
var A = "Log!nEnc";
var VE_PASSWORD_KEYS = [y, w, A];

function encryptVeBlock(block) {
    var result = block;
    for (var keyIndex = 0; keyIndex < VE_PASSWORD_KEYS.length; keyIndex++) {
        var keyBlocks = getKeyBytes(VE_PASSWORD_KEYS[keyIndex]);
        for (var blockIndex = 0; blockIndex < keyBlocks.length; blockIndex++) {
            result = enc(result, keyBlocks[blockIndex])
        }
    }
    return result
}

var strEnc = function(r) {
    var source = String(r == null ? "" : r);
    var ciphertext = "";
    for (var offset = 0; offset < source.length; offset += 4) {
        ciphertext += bt64ToHex(encryptVeBlock(strToBt(source.substring(offset, offset + 4))))
    }
    return ciphertext
};
function getKeyBytes(r) {
    var a = new Array;
    var e = r.length;
    var n = parseInt(e / 4);
    var s = e % 4;
    var v = 0;
    for (v = 0; v < n; v++) {
        a[v] = strToBt(r.substring(v * 4 + 0, v * 4 + 4))
    }
    if (s > 0) {
        a[v] = strToBt(r.substring(v * 4 + 0, e))
    }
    return a
}
function strToBt(r) {
    var a = r.length;
    var e = new Array(64);
    if (a < 4) {
        var n = 0
          , s = 0
          , v = 0
          , t = 0;
        for (n = 0; n < a; n++) {
            var m = r.charCodeAt(n);
            for (s = 0; s < 16; s++) {
                var o = 1
                  , c = 0;
                for (c = 15; c > s; c--) {
                    o *= 2
                }
                e[16 * n + s] = parseInt(m / o) % 2
            }
        }
        for (v = a; v < 4; v++) {
            var m = 0;
            for (t = 0; t < 16; t++) {
                var o = 1
                  , c = 0;
                for (c = 15; c > t; c--) {
                    o *= 2
                }
                e[16 * v + t] = parseInt(m / o) % 2
            }
        }
    } else {
        for (n = 0; n < 4; n++) {
            var m = r.charCodeAt(n);
            for (s = 0; s < 16; s++) {
                var o = 1;
                for (c = 15; c > s; c--) {
                    o *= 2
                }
                e[16 * n + s] = parseInt(m / o) % 2
            }
        }
    }
    return e
}
function enc(r, a) {
    var e = generateKeys(a);
    var n = initPermute(r);
    var s = new Array(32);
    var v = new Array(32);
    var t = new Array(32);
    var m = 0
      , o = 0
      , c = 0
      , f = 0
      , i = 0;
    for (c = 0; c < 32; c++) {
        s[c] = n[c];
        v[c] = n[32 + c]
    }
    for (m = 0; m < 16; m++) {
        for (o = 0; o < 32; o++) {
            t[o] = s[o];
            s[o] = v[o]
        }
        var b = new Array(48);
        for (f = 0; f < 48; f++) {
            b[f] = e[m][f]
        }
        var k = xor(pPermute(sBoxPermute(xor(expandPermute(v), b))), t);
        for (i = 0; i < 32; i++) {
            v[i] = k[i]
        }
    }
    var u = new Array(64);
    for (m = 0; m < 32; m++) {
        u[m] = v[m];
        u[32 + m] = s[m]
    }
    return finallyPermute(u)
}

function hexToBt64(value) {
    var bits = new Array(64);
    for (var hexIndex = 0; hexIndex < 16; hexIndex++) {
        var number = parseInt(value.charAt(hexIndex), 16);
        for (var bitIndex = 0; bitIndex < 4; bitIndex++) {
            bits[hexIndex * 4 + bitIndex] = number >> (3 - bitIndex) & 1
        }
    }
    return bits
}

function decryptVeDesBlock(block, keyBlock) {
    var roundKeys = generateKeys(keyBlock);
    var permuted = initPermute(block);
    var left = permuted.slice(0, 32);
    var right = permuted.slice(32, 64);
    for (var round = 15; round >= 0; round--) {
        var previousLeft = left;
        left = right;
        right = xor(pPermute(sBoxPermute(xor(expandPermute(right), roundKeys[round]))), previousLeft)
    }
    return finallyPermute(right.concat(left))
}

function decryptVeBlock(block) {
    var result = block;
    for (var keyIndex = VE_PASSWORD_KEYS.length - 1; keyIndex >= 0; keyIndex--) {
        var keyBlocks = getKeyBytes(VE_PASSWORD_KEYS[keyIndex]);
        for (var blockIndex = keyBlocks.length - 1; blockIndex >= 0; blockIndex--) {
            result = decryptVeDesBlock(result, keyBlocks[blockIndex])
        }
    }
    return result
}

function bt64ToText(bits) {
    var text = "";
    for (var offset = 0; offset < 64; offset += 16) {
        var code = 0;
        for (var bitIndex = 0; bitIndex < 16; bitIndex++) {
            code = code << 1 | bits[offset + bitIndex]
        }
        text += String.fromCharCode(code)
    }
    return text
}

var strDec = function(value) {
    var ciphertext = String(value == null ? "" : value).trim().toUpperCase();
    if (!ciphertext || !/^[0-9A-F]+$/.test(ciphertext) || ciphertext.length % 16 !== 0) {
        return ""
    }
    var plaintext = "";
    for (var offset = 0; offset < ciphertext.length; offset += 16) {
        plaintext += bt64ToText(decryptVeBlock(hexToBt64(ciphertext.substring(offset, offset + 16))))
    }
    plaintext = plaintext.replace(/\0+$/g, "");
    return strEnc(plaintext).toUpperCase() === ciphertext ? plaintext : ""
};

function generateKeys(r) {
    var a = new Array(56);
    var e = new Array;
    e[0] = new Array;
    e[1] = new Array;
    e[2] = new Array;
    e[3] = new Array;
    e[4] = new Array;
    e[5] = new Array;
    e[6] = new Array;
    e[7] = new Array;
    e[8] = new Array;
    e[9] = new Array;
    e[10] = new Array;
    e[11] = new Array;
    e[12] = new Array;
    e[13] = new Array;
    e[14] = new Array;
    e[15] = new Array;
    var n = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
    for (s = 0; s < 7; s++) {
        for (j = 0,
        k = 7; j < 8; j++,
        k--) {
            a[s * 8 + j] = r[8 * k + s]
        }
    }
    var s = 0;
    for (s = 0; s < 16; s++) {
        var v = 0;
        var t = 0;
        for (j = 0; j < n[s]; j++) {
            v = a[0];
            t = a[28];
            for (k = 0; k < 27; k++) {
                a[k] = a[k + 1];
                a[28 + k] = a[29 + k]
            }
            a[27] = v;
            a[55] = t
        }
        var o = new Array(48);
        o[0] = a[13];
        o[1] = a[16];
        o[2] = a[10];
        o[3] = a[23];
        o[4] = a[0];
        o[5] = a[4];
        o[6] = a[2];
        o[7] = a[27];
        o[8] = a[14];
        o[9] = a[5];
        o[10] = a[20];
        o[11] = a[9];
        o[12] = a[22];
        o[13] = a[18];
        o[14] = a[11];
        o[15] = a[3];
        o[16] = a[25];
        o[17] = a[7];
        o[18] = a[15];
        o[19] = a[6];
        o[20] = a[26];
        o[21] = a[19];
        o[22] = a[12];
        o[23] = a[1];
        o[24] = a[40];
        o[25] = a[51];
        o[26] = a[30];
        o[27] = a[36];
        o[28] = a[46];
        o[29] = a[54];
        o[30] = a[29];
        o[31] = a[39];
        o[32] = a[50];
        o[33] = a[44];
        o[34] = a[32];
        o[35] = a[47];
        o[36] = a[43];
        o[37] = a[48];
        o[38] = a[38];
        o[39] = a[55];
        o[40] = a[33];
        o[41] = a[52];
        o[42] = a[45];
        o[43] = a[41];
        o[44] = a[49];
        o[45] = a[35];
        o[46] = a[28];
        o[47] = a[31];
        switch (s) {
        case 0:
            for (m = 0; m < 48; m++) {
                e[0][m] = o[m]
            }
            break;
        case 1:
            for (m = 0; m < 48; m++) {
                e[1][m] = o[m]
            }
            break;
        case 2:
            for (m = 0; m < 48; m++) {
                e[2][m] = o[m]
            }
            break;
        case 3:
            for (m = 0; m < 48; m++) {
                e[3][m] = o[m]
            }
            break;
        case 4:
            for (m = 0; m < 48; m++) {
                e[4][m] = o[m]
            }
            break;
        case 5:
            for (m = 0; m < 48; m++) {
                e[5][m] = o[m]
            }
            break;
        case 6:
            for (m = 0; m < 48; m++) {
                e[6][m] = o[m]
            }
            break;
        case 7:
            for (m = 0; m < 48; m++) {
                e[7][m] = o[m]
            }
            break;
        case 8:
            for (m = 0; m < 48; m++) {
                e[8][m] = o[m]
            }
            break;
        case 9:
            for (m = 0; m < 48; m++) {
                e[9][m] = o[m]
            }
            break;
        case 10:
            for (m = 0; m < 48; m++) {
                e[10][m] = o[m]
            }
            break;
        case 11:
            for (m = 0; m < 48; m++) {
                e[11][m] = o[m]
            }
            break;
        case 12:
            for (m = 0; m < 48; m++) {
                e[12][m] = o[m]
            }
            break;
        case 13:
            for (m = 0; m < 48; m++) {
                e[13][m] = o[m]
            }
            break;
        case 14:
            for (m = 0; m < 48; m++) {
                e[14][m] = o[m]
            }
            break;
        case 15:
            for (m = 0; m < 48; m++) {
                e[15][m] = o[m]
            }
            break
        }
    }
    return e
}
function initPermute(r) {
    var a = new Array(64);
    for (i = 0,
    m = 1,
    n = 0; i < 4; i++,
    m += 2,
    n += 2) {
        for (j = 7,
        k = 0; j >= 0; j--,
        k++) {
            a[i * 8 + k] = r[j * 8 + m];
            a[i * 8 + k + 32] = r[j * 8 + n]
        }
    }
    return a
}
function xor(r, a) {
    var e = new Array(r.length);
    for (i = 0; i < r.length; i++) {
        e[i] = r[i] ^ a[i]
    }
    return e
}
function pPermute(r) {
    var a = new Array(32);
    a[0] = r[15];
    a[1] = r[6];
    a[2] = r[19];
    a[3] = r[20];
    a[4] = r[28];
    a[5] = r[11];
    a[6] = r[27];
    a[7] = r[16];
    a[8] = r[0];
    a[9] = r[14];
    a[10] = r[22];
    a[11] = r[25];
    a[12] = r[4];
    a[13] = r[17];
    a[14] = r[30];
    a[15] = r[9];
    a[16] = r[1];
    a[17] = r[7];
    a[18] = r[23];
    a[19] = r[13];
    a[20] = r[31];
    a[21] = r[26];
    a[22] = r[2];
    a[23] = r[8];
    a[24] = r[18];
    a[25] = r[12];
    a[26] = r[29];
    a[27] = r[5];
    a[28] = r[21];
    a[29] = r[10];
    a[30] = r[3];
    a[31] = r[24];
    return a
}
function sBoxPermute(r) {
    var a = new Array(32);
    var e = "";
    var n = [[14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7], [0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8], [4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0], [15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13]];
    var s = [[15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10], [3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5], [0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15], [13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9]];
    var v = [[10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8], [13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1], [13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7], [1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12]];
    var t = [[7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15], [13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9], [10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4], [3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14]];
    var o = [[2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9], [14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6], [4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14], [11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3]];
    var c = [[12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11], [10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8], [9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6], [4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13]];
    var f = [[4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1], [13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6], [1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2], [6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12]];
    var i = [[13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7], [1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2], [7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8], [2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11]];
    for (m = 0; m < 8; m++) {
        var b = 0
          , k = 0;
        b = r[m * 6 + 0] * 2 + r[m * 6 + 5];
        k = r[m * 6 + 1] * 2 * 2 * 2 + r[m * 6 + 2] * 2 * 2 + r[m * 6 + 3] * 2 + r[m * 6 + 4];
        switch (m) {
        case 0:
            e = getBoxBinary(n[b][k]);
            break;
        case 1:
            e = getBoxBinary(s[b][k]);
            break;
        case 2:
            e = getBoxBinary(v[b][k]);
            break;
        case 3:
            e = getBoxBinary(t[b][k]);
            break;
        case 4:
            e = getBoxBinary(o[b][k]);
            break;
        case 5:
            e = getBoxBinary(c[b][k]);
            break;
        case 6:
            e = getBoxBinary(f[b][k]);
            break;
        case 7:
            e = getBoxBinary(i[b][k]);
            break
        }
        a[m * 4 + 0] = parseInt(e.substring(0, 1));
        a[m * 4 + 1] = parseInt(e.substring(1, 2));
        a[m * 4 + 2] = parseInt(e.substring(2, 3));
        a[m * 4 + 3] = parseInt(e.substring(3, 4))
    }
    return a
}
function expandPermute(r) {
    var a = new Array(48);
    for (i = 0; i < 8; i++) {
        if (i == 0) {
            a[i * 6 + 0] = r[31]
        } else {
            a[i * 6 + 0] = r[i * 4 - 1]
        }
        a[i * 6 + 1] = r[i * 4 + 0];
        a[i * 6 + 2] = r[i * 4 + 1];
        a[i * 6 + 3] = r[i * 4 + 2];
        a[i * 6 + 4] = r[i * 4 + 3];
        if (i == 7) {
            a[i * 6 + 5] = r[0]
        } else {
            a[i * 6 + 5] = r[i * 4 + 4]
        }
    }
    return a
}
function getBoxBinary(r) {
    var a = "";
    switch (r) {
    case 0:
        a = "0000";
        break;
    case 1:
        a = "0001";
        break;
    case 2:
        a = "0010";
        break;
    case 3:
        a = "0011";
        break;
    case 4:
        a = "0100";
        break;
    case 5:
        a = "0101";
        break;
    case 6:
        a = "0110";
        break;
    case 7:
        a = "0111";
        break;
    case 8:
        a = "1000";
        break;
    case 9:
        a = "1001";
        break;
    case 10:
        a = "1010";
        break;
    case 11:
        a = "1011";
        break;
    case 12:
        a = "1100";
        break;
    case 13:
        a = "1101";
        break;
    case 14:
        a = "1110";
        break;
    case 15:
        a = "1111";
        break
    }
    return a
}
function finallyPermute(r) {
    var a = new Array(64);
    a[0] = r[39];
    a[1] = r[7];
    a[2] = r[47];
    a[3] = r[15];
    a[4] = r[55];
    a[5] = r[23];
    a[6] = r[63];
    a[7] = r[31];
    a[8] = r[38];
    a[9] = r[6];
    a[10] = r[46];
    a[11] = r[14];
    a[12] = r[54];
    a[13] = r[22];
    a[14] = r[62];
    a[15] = r[30];
    a[16] = r[37];
    a[17] = r[5];
    a[18] = r[45];
    a[19] = r[13];
    a[20] = r[53];
    a[21] = r[21];
    a[22] = r[61];
    a[23] = r[29];
    a[24] = r[36];
    a[25] = r[4];
    a[26] = r[44];
    a[27] = r[12];
    a[28] = r[52];
    a[29] = r[20];
    a[30] = r[60];
    a[31] = r[28];
    a[32] = r[35];
    a[33] = r[3];
    a[34] = r[43];
    a[35] = r[11];
    a[36] = r[51];
    a[37] = r[19];
    a[38] = r[59];
    a[39] = r[27];
    a[40] = r[34];
    a[41] = r[2];
    a[42] = r[42];
    a[43] = r[10];
    a[44] = r[50];
    a[45] = r[18];
    a[46] = r[58];
    a[47] = r[26];
    a[48] = r[33];
    a[49] = r[1];
    a[50] = r[41];
    a[51] = r[9];
    a[52] = r[49];
    a[53] = r[17];
    a[54] = r[57];
    a[55] = r[25];
    a[56] = r[32];
    a[57] = r[0];
    a[58] = r[40];
    a[59] = r[8];
    a[60] = r[48];
    a[61] = r[16];
    a[62] = r[56];
    a[63] = r[24];
    return a
}
function bt64ToHex(r) {
    var a = "";
    for (i = 0; i < 16; i++) {
        var e = "";
        for (j = 0; j < 4; j++) {
            e += r[i * 4 + j]
        }
        a += bt4ToHex(e)
    }
    return a
}
function bt4ToHex(r) {
    var a;
    switch (r) {
    case "0000":
        a = "0";
        break;
    case "0001":
        a = "1";
        break;
    case "0010":
        a = "2";
        break;
    case "0011":
        a = "3";
        break;
    case "0100":
        a = "4";
        break;
    case "0101":
        a = "5";
        break;
    case "0110":
        a = "6";
        break;
    case "0111":
        a = "7";
        break;
    case "1000":
        a = "8";
        break;
    case "1001":
        a = "9";
        break;
    case "1010":
        a = "A";
        break;
    case "1011":
        a = "B";
        break;
    case "1100":
        a = "C";
        break;
    case "1101":
        a = "D";
        break;
    case "1110":
        a = "E";
        break;
    case "1111":
        a = "F";
        break
    }
    return a
}
