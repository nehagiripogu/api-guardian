/*
  Warnings:

  - Added the required column `position` to the `Change` table without a default value. This is not possible if the table is not empty.
  - Added the required column `rulesVersion` to the `Comparison` table without a default value. This is not possible if the table is not empty.
  - Added the required column `scoreVersion` to the `Comparison` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE `Change` ADD COLUMN `details` JSON NULL,
    ADD COLUMN `operationKey` TEXT NULL,
    ADD COLUMN `position` INTEGER NOT NULL,
    MODIFY `path` TEXT NULL,
    MODIFY `location` TEXT NOT NULL,
    MODIFY `migration` TEXT NULL;

-- AlterTable
ALTER TABLE `Comparison` ADD COLUMN `rulesVersion` VARCHAR(20) NOT NULL,
    ADD COLUMN `scoreVersion` VARCHAR(20) NOT NULL;

-- CreateIndex
CREATE INDEX `Change_comparisonId_position_idx` ON `Change`(`comparisonId`, `position`);
