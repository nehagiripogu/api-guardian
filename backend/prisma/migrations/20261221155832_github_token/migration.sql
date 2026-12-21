-- AlterTable
ALTER TABLE `githubconnection` ADD COLUMN `accessToken` TEXT NULL,
    ADD COLUMN `tokenKind` VARCHAR(10) NULL;
