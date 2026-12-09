-- AlterTable
ALTER TABLE "guardians" ADD COLUMN     "cnic" TEXT,
ADD COLUMN     "whatsapp" TEXT;

-- AlterTable
ALTER TABLE "school_settings" ADD COLUMN     "accountTitle" TEXT,
ADD COLUMN     "bankIban" TEXT,
ADD COLUMN     "bankName" TEXT;

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "placeOfBirth" TEXT,
ADD COLUMN     "previousSchool" TEXT,
ADD COLUMN     "religion" TEXT,
ADD COLUMN     "remarks" TEXT,
ADD COLUMN     "transportRoute" TEXT;
