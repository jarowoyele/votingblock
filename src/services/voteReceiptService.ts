import { Vote, VoteReceipt, BlockchainTransaction } from '../types';
import { CryptoService } from './cryptoService';
import { StorageService } from './storageService';
import { EnhancedBlockchainService } from './enhancedBlockchainService';

export class VoteReceiptService {
  private static readonly RECEIPTS_KEY = 'vote_receipts';

  static async generateReceipt(
    vote: Vote,
    transaction: BlockchainTransaction,
    voterId: string
  ): Promise<VoteReceipt> {
    const receiptId = crypto.randomUUID();
    const timestamp = new Date();
    
    const receiptData = {
      receiptId,
      voteId: vote.id,
      electionId: vote.electionId,
      voterId,
      transactionId: transaction.id,
      timestamp,
      blockIndex: transaction.blockIndex
    };

    const cryptographicProof = await this.generateCryptographicProof(receiptData);
    const verificationCode = await this.generateVerificationCode(receiptData);

    const receipt: VoteReceipt = {
      id: receiptId,
      voteId: vote.id,
      electionId: vote.electionId,
      voterId,
      transactionId: transaction.id,
      timestamp,
      blockIndex: transaction.blockIndex,
      cryptographicProof,
      verificationCode,
      qrCodeData: this.generateQRCodeData(receiptData, cryptographicProof),
      isVerified: true,
      merkleProof: await this.generateMerkleProof(transaction)
    };

    await this.storeReceipt(receipt);
    return receipt;
  }

  private static async generateCryptographicProof(data: any): Promise<string> {
    const dataString = JSON.stringify(data);
    const hash = await CryptoService.generateHash(dataString);
    const signature = await CryptoService.encryptData(hash);
    return signature;
  }

  private static async generateVerificationCode(data: any): Promise<string> {
    const hash = await CryptoService.generateHash(JSON.stringify(data));
    return hash.substring(0, 16).toUpperCase();
  }

  private static generateQRCodeData(data: any, proof: string): string {
    return JSON.stringify({
      receiptId: data.receiptId,
      voteId: data.voteId,
      electionId: data.electionId,
      transactionId: data.transactionId,
      timestamp: data.timestamp,
      proof
    });
  }

  private static async generateMerkleProof(transaction: BlockchainTransaction): Promise<string[]> {
    if (!transaction.blockIndex) {
      return [];
    }

    const blockchain = await EnhancedBlockchainService.getBlockchain();
    const block = blockchain[transaction.blockIndex];
    
    if (!block || !block.transactions) {
      return [];
    }

    const txHashes = await Promise.all(
      block.transactions.map(tx => CryptoService.generateHash(JSON.stringify(tx)))
    );

    const txIndex = block.transactions.findIndex(tx => tx.id === transaction.id);
    if (txIndex === -1) {
      return [];
    }

    const proof: string[] = [];
    let currentIndex = txIndex;
    let currentLevel = txHashes;

    while (currentLevel.length > 1) {
      const newLevel: string[] = [];
      
      for (let i = 0; i < currentLevel.length; i += 2) {
        if (i + 1 < currentLevel.length) {
          const combined = currentLevel[i] + currentLevel[i + 1];
          const hash = await CryptoService.generateHash(combined);
          newLevel.push(hash);
          
          if (i === currentIndex || i + 1 === currentIndex) {
            proof.push(i === currentIndex ? currentLevel[i + 1] : currentLevel[i]);
            currentIndex = Math.floor(i / 2);
          }
        } else {
          newLevel.push(currentLevel[i]);
        }
      }
      
      currentLevel = newLevel;
    }

    return proof;
  }

  static async verifyReceipt(receiptId: string): Promise<{
    valid: boolean;
    receipt?: VoteReceipt;
    blockchainConfirmed: boolean;
    message: string;
  }> {
    const receipt = await this.getReceipt(receiptId);
    
    if (!receipt) {
      return {
        valid: false,
        blockchainConfirmed: false,
        message: 'Receipt not found'
      };
    }

    const dataToVerify = {
      receiptId: receipt.id,
      voteId: receipt.voteId,
      electionId: receipt.electionId,
      voterId: receipt.voterId,
      transactionId: receipt.transactionId,
      timestamp: receipt.timestamp,
      blockIndex: receipt.blockIndex
    };

    const expectedProof = await this.generateCryptographicProof(dataToVerify);
    const proofValid = receipt.cryptographicProof === expectedProof;

    const blockchainConfirmed = await this.verifyOnBlockchain(receipt);

    return {
      valid: proofValid && blockchainConfirmed,
      receipt,
      blockchainConfirmed,
      message: proofValid && blockchainConfirmed 
        ? 'Receipt is valid and confirmed on blockchain'
        : proofValid 
          ? 'Receipt is valid but not yet confirmed on blockchain'
          : 'Receipt validation failed'
    };
  }

  private static async verifyOnBlockchain(receipt: VoteReceipt): Promise<boolean> {
    if (receipt.blockIndex === undefined) {
      return false;
    }

    const blockchain = await EnhancedBlockchainService.getBlockchain();
    const block = blockchain[receipt.blockIndex];
    
    if (!block || !block.transactions) {
      return false;
    }

    const transaction = block.transactions.find(tx => tx.id === receipt.transactionId);
    return !!transaction && transaction.status === 'confirmed';
  }

  private static async storeReceipt(receipt: VoteReceipt): Promise<void> {
    const receipts = await this.getAllReceipts();
    receipts.push(receipt);
    await StorageService.setItem(this.RECEIPTS_KEY, receipts);
  }

  static async getReceipt(receiptId: string): Promise<VoteReceipt | null> {
    const receipts = await this.getAllReceipts();
    return receipts.find(r => r.id === receiptId) || null;
  }

  static async getReceiptsByVoter(voterId: string): Promise<VoteReceipt[]> {
    const receipts = await this.getAllReceipts();
    return receipts.filter(r => r.voterId === voterId);
  }

  static async getReceiptsByElection(electionId: string): Promise<VoteReceipt[]> {
    const receipts = await this.getAllReceipts();
    return receipts.filter(r => r.electionId === electionId);
  }

  private static async getAllReceipts(): Promise<VoteReceipt[]> {
    const receipts = await StorageService.getItem(this.RECEIPTS_KEY);
    return receipts || [];
  }

  static async getReceiptByTransaction(transactionId: string): Promise<VoteReceipt | null> {
    const receipts = await this.getAllReceipts();
    return receipts.find(r => r.transactionId === transactionId) || null;
  }

  static async getReceiptStats(): Promise<{
    totalReceipts: number;
    verifiedReceipts: number;
    unverifiedReceipts: number;
  }> {
    const receipts = await this.getAllReceipts();
    const verified = receipts.filter(r => r.isVerified).length;
    
    return {
      totalReceipts: receipts.length,
      verifiedReceipts: verified,
      unverifiedReceipts: receipts.length - verified
    };
  }
}
