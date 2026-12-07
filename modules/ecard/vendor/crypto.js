(function initBjtuEcardCrypto(global) {
  'use strict';

  // 一卡通服务大厅的请求/响应加密：
  // - 请求体参数用随机 16 位 AES 密钥做 AES-128-ECB + PKCS7，Base64 输出；
  // - AES 密钥用服务端 RSA-1024 公钥（PKCS#1 v1.5）加密；
  // - 响应 data 前 16 个字符是本次响应的 AES 密钥，其余是 Base64 密文。
  // 与站点使用的 CryptoJS.AES / JSEncrypt 行为一致。

  const SBOX = new Uint8Array([
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
  ]);

  const INV_SBOX = new Uint8Array(256);
  SBOX.forEach((value, index) => { INV_SBOX[value] = index; });

  const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  function xtime(value) {
    return ((value << 1) ^ ((value & 0x80) ? 0x1b : 0)) & 0xff;
  }

  function multiply(a, b) {
    let result = 0;
    let left = a;
    let right = b;
    for (let i = 0; i < 8; i += 1) {
      if (right & 1) result ^= left;
      left = xtime(left);
      right >>= 1;
    }
    return result & 0xff;
  }

  function expandKey(key) {
    const expanded = new Uint8Array(176);
    expanded.set(key);
    for (let offset = 16; offset < 176; offset += 4) {
      let t0 = expanded[offset - 4];
      let t1 = expanded[offset - 3];
      let t2 = expanded[offset - 2];
      let t3 = expanded[offset - 1];
      if (offset % 16 === 0) {
        const rotated = [SBOX[t1], SBOX[t2], SBOX[t3], SBOX[t0]];
        rotated[0] ^= RCON[offset / 16];
        [t0, t1, t2, t3] = rotated;
      }
      expanded[offset] = expanded[offset - 16] ^ t0;
      expanded[offset + 1] = expanded[offset - 15] ^ t1;
      expanded[offset + 2] = expanded[offset - 14] ^ t2;
      expanded[offset + 3] = expanded[offset - 13] ^ t3;
    }
    return expanded;
  }

  function addRoundKey(state, expanded, round) {
    const offset = round * 16;
    for (let i = 0; i < 16; i += 1) state[i] ^= expanded[offset + i];
  }

  function subBytes(state, box) {
    for (let i = 0; i < 16; i += 1) state[i] = box[state[i]];
  }

  function shiftRows(state, inverse) {
    for (let row = 1; row < 4; row += 1) {
      const values = [state[row], state[row + 4], state[row + 8], state[row + 12]];
      for (let column = 0; column < 4; column += 1) {
        const source = inverse ? (column - row + 4) % 4 : (column + row) % 4;
        state[row + 4 * column] = values[source];
      }
    }
  }

  function mixColumns(state, inverse) {
    for (let column = 0; column < 4; column += 1) {
      const offset = column * 4;
      const a0 = state[offset];
      const a1 = state[offset + 1];
      const a2 = state[offset + 2];
      const a3 = state[offset + 3];
      if (inverse) {
        state[offset] = multiply(a0, 0x0e) ^ multiply(a1, 0x0b) ^ multiply(a2, 0x0d) ^ multiply(a3, 0x09);
        state[offset + 1] = multiply(a0, 0x09) ^ multiply(a1, 0x0e) ^ multiply(a2, 0x0b) ^ multiply(a3, 0x0d);
        state[offset + 2] = multiply(a0, 0x0d) ^ multiply(a1, 0x09) ^ multiply(a2, 0x0e) ^ multiply(a3, 0x0b);
        state[offset + 3] = multiply(a0, 0x0b) ^ multiply(a1, 0x0d) ^ multiply(a2, 0x09) ^ multiply(a3, 0x0e);
      } else {
        state[offset] = multiply(a0, 2) ^ multiply(a1, 3) ^ a2 ^ a3;
        state[offset + 1] = a0 ^ multiply(a1, 2) ^ multiply(a2, 3) ^ a3;
        state[offset + 2] = a0 ^ a1 ^ multiply(a2, 2) ^ multiply(a3, 3);
        state[offset + 3] = multiply(a0, 3) ^ a1 ^ a2 ^ multiply(a3, 2);
      }
    }
  }

  function encryptBlock(block, expanded) {
    const state = Uint8Array.from(block);
    addRoundKey(state, expanded, 0);
    for (let round = 1; round < 10; round += 1) {
      subBytes(state, SBOX);
      shiftRows(state, false);
      mixColumns(state, false);
      addRoundKey(state, expanded, round);
    }
    subBytes(state, SBOX);
    shiftRows(state, false);
    addRoundKey(state, expanded, 10);
    return state;
  }

  function decryptBlock(block, expanded) {
    const state = Uint8Array.from(block);
    addRoundKey(state, expanded, 10);
    for (let round = 9; round > 0; round -= 1) {
      shiftRows(state, true);
      subBytes(state, INV_SBOX);
      addRoundKey(state, expanded, round);
      mixColumns(state, true);
    }
    shiftRows(state, true);
    subBytes(state, INV_SBOX);
    addRoundKey(state, expanded, 0);
    return state;
  }

  function pkcs7Pad(bytes) {
    const padding = 16 - (bytes.length % 16);
    const output = new Uint8Array(bytes.length + padding);
    output.set(bytes);
    output.fill(padding, bytes.length);
    return output;
  }

  function pkcs7Unpad(bytes) {
    if (!bytes.length || bytes.length % 16 !== 0) throw new Error('密文长度无效');
    const padding = bytes[bytes.length - 1];
    if (padding < 1 || padding > 16 || padding > bytes.length) throw new Error('填充无效');
    for (let i = bytes.length - padding; i < bytes.length; i += 1) {
      if (bytes[i] !== padding) throw new Error('填充无效');
    }
    return bytes.subarray(0, bytes.length - padding);
  }

  function aesEncrypt(bytes, keyBytes) {
    const expanded = expandKey(keyBytes);
    const padded = pkcs7Pad(bytes);
    const output = new Uint8Array(padded.length);
    for (let offset = 0; offset < padded.length; offset += 16) {
      output.set(encryptBlock(padded.subarray(offset, offset + 16), expanded), offset);
    }
    return output;
  }

  function aesDecrypt(bytes, keyBytes) {
    if (bytes.length % 16 !== 0) throw new Error('密文长度无效');
    const expanded = expandKey(keyBytes);
    const output = new Uint8Array(bytes.length);
    for (let offset = 0; offset < bytes.length; offset += 16) {
      output.set(decryptBlock(bytes.subarray(offset, offset + 16), expanded), offset);
    }
    return pkcs7Unpad(output);
  }

  function bytesToBase64(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  }

  function base64ToBytes(text) {
    const binary = atob(String(text || '').replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function randomString(length) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const values = crypto.getRandomValues(new Uint8Array(length));
    let output = '';
    for (let i = 0; i < length; i += 1) output += alphabet[values[i] % alphabet.length];
    return output;
  }

  function utf8Encode(text) {
    return new TextEncoder().encode(String(text));
  }

  function utf8Decode(bytes) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  function aesEncryptText(text, key) {
    const keyBytes = utf8Encode(key);
    if (keyBytes.length !== 16) throw new Error('AES 密钥长度必须为 16 字节');
    return bytesToBase64(aesEncrypt(utf8Encode(text), keyBytes));
  }

  function aesDecryptText(cipherBase64, key) {
    const keyBytes = utf8Encode(key);
    if (keyBytes.length !== 16) throw new Error('AES 密钥长度必须为 16 字节');
    return utf8Decode(aesDecrypt(base64ToBytes(cipherBase64), keyBytes));
  }

  // ---------- RSA（PKCS#1 v1.5）----------

  function readDer(bytes, offset) {
    let position = Number(offset) || 0;
    const tag = bytes[position];
    position += 1;
    let length = bytes[position];
    position += 1;
    if (length & 0x80) {
      const count = length & 0x7f;
      length = 0;
      for (let i = 0; i < count; i += 1) {
        length = (length << 8) | bytes[position];
        position += 1;
      }
    }
    const content = bytes.subarray(position, position + length);
    return { tag, content, next: position + length };
  }

  function bytesToBigInt(bytes) {
    let hex = '';
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
    return hex ? BigInt(`0x${hex}`) : 0n;
  }

  function bigIntToBytes(value, length) {
    let hex = value.toString(16);
    if (hex.length % 2) hex = `0${hex}`;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (!length) return bytes;
    const output = new Uint8Array(length);
    output.set(bytes.length > length ? bytes.subarray(bytes.length - length) : bytes, Math.max(0, length - bytes.length));
    return output;
  }

  function parseRsaPublicKey(spkiBase64) {
    const raw = base64ToBytes(spkiBase64);
    const outer = readDer(raw, 0);
    if (outer.tag !== 0x30) throw new Error('RSA 公钥格式无效');
    const algorithm = readDer(outer.content, 0);
    const bitString = readDer(outer.content, algorithm.next);
    if (bitString.tag !== 0x03 || bitString.content[0] !== 0) throw new Error('RSA 公钥格式无效');
    const sequence = readDer(bitString.content, 1);
    const modulus = readDer(sequence.content, 0);
    const exponent = readDer(sequence.content, modulus.next);
    const modulusValue = bytesToBigInt(modulus.content);
    return {
      modulus: modulusValue,
      exponent: bytesToBigInt(exponent.content),
      // INTEGER 可能带一个前导 0x00 符号位，长度按数值本身计算。
      size: Math.ceil(modulusValue.toString(16).length / 2)
    };
  }

  function modPow(base, exponent, modulus) {
    let result = 1n;
    let factor = base % modulus;
    let power = exponent;
    while (power > 0n) {
      if (power & 1n) result = (result * factor) % modulus;
      factor = (factor * factor) % modulus;
      power >>= 1n;
    }
    return result;
  }

  function rsaEncryptText(text, spkiBase64) {
    const { modulus, exponent, size } = parseRsaPublicKey(spkiBase64);
    const message = utf8Encode(text);
    if (message.length > size - 11) throw new Error('RSA 明文过长');
    const block = new Uint8Array(size);
    block[0] = 0x00;
    block[1] = 0x02;
    const paddingLength = size - message.length - 3;
    const random = crypto.getRandomValues(new Uint8Array(paddingLength));
    for (let i = 0; i < paddingLength; i += 1) random[i] = random[i] || 1;
    block.set(random, 2);
    block[2 + paddingLength] = 0x00;
    block.set(message, 3 + paddingLength);
    const cipher = modPow(bytesToBigInt(block), exponent, modulus);
    return bytesToBase64(bigIntToBytes(cipher, size));
  }

  // ---------- 站点封装 ----------

  function encryptBody(payload, publicKey) {
    const aesKey = randomString(16);
    return {
      data: aesEncryptText(JSON.stringify(payload), aesKey),
      aesKey: rsaEncryptText(aesKey, publicKey)
    };
  }

  function decodeResponseData(data) {
    if (typeof data !== 'string' || data.length <= 16) throw new Error('响应 data 无效');
    const text = aesDecryptText(data.slice(16), data.slice(0, 16));
    if (/^\s*[{[]/.test(text)) return JSON.parse(text);
    return text;
  }

  // 站点封装会“先尝试解密，失败则把原始响应交给回调”，这里保持一致。
  function decodeResponse(response) {
    if (response && typeof response.data === 'string' && response.data.length > 16) {
      try {
        return decodeResponseData(response.data);
      } catch {
        return response;
      }
    }
    return response;
  }

  global.BjtuEcardCrypto = Object.freeze({
    randomString,
    aesEncryptText,
    aesDecryptText,
    rsaEncryptText,
    parseRsaPublicKey,
    encryptBody,
    decodeResponseData,
    decodeResponse
  });
})(globalThis);
