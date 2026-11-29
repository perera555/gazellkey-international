-- CreateTable
CREATE TABLE "PinDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceKeyHash" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "pinLength" INTEGER NOT NULL,
    "label" TEXT,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PinDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PinDevice_deviceKeyHash_key" ON "PinDevice"("deviceKeyHash");

-- CreateIndex
CREATE INDEX "PinDevice_userId_idx" ON "PinDevice"("userId");

-- AddForeignKey
ALTER TABLE "PinDevice" ADD CONSTRAINT "PinDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
