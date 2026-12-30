-- AlterTable
ALTER TABLE `GithubConnection` ADD COLUMN `accessToken` TEXT NULL,
    ADD COLUMN `tokenKind` VARCHAR(10) NULL;
