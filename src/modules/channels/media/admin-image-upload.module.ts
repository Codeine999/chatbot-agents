import { Module } from '@nestjs/common';
import { StorageModule } from '../../../infra/storage/storage.module';
import { MultipartUploadModule } from '../../../shared/upload/multipart-upload.module';
import { AdminImageUploadService } from './admin-image-upload.service';

@Module({
  imports: [StorageModule, MultipartUploadModule],
  providers: [AdminImageUploadService],
  exports: [AdminImageUploadService],
})
export class AdminImageUploadModule {}
