import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PublicSettingsDto, UpdateSettingsDto } from './dto/settings.dto';
import { MAX_LOGO_BYTES, SettingsService } from './settings.service';

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'Public branding/locale settings (used by the login page)' })
  getPublic(): Promise<PublicSettingsDto> {
    return this.settingsService.getPublic();
  }

  /**
   * Public logo (Phase 2): the login page, sidebar and print headers show
   * the school logo without a login, so this route has no auth. It serves
   * only the single logo FileObject referenced by SchoolSettings.
   */
  @Public()
  @Get('logo')
  @ApiOperation({ summary: 'School logo image (public branding)' })
  async getLogo(@Res() res: Response): Promise<void> {
    // Phase 5 — the 404 must never be cached: set no-store BEFORE the
    // service call so an error response carries it too. Mohsin's browser
    // kept showing a broken logo because a 404 for the logo URL was
    // cached from before the logo worked. On success the header is
    // replaced with a long immutable cache — safe because the web
    // appends the server-side logoVersion to the URL, so the URL
    // changes whenever the logo does.
    res.setHeader('Cache-Control', 'no-store');
    // Phase 5 — THE root cause of the logo never showing in a browser:
    // Helmet sends `Cross-Origin-Resource-Policy: same-origin`, and the
    // web runs on a different origin than the API (localhost:3000 vs
    // :3001 locally; two onrender.com subdomains live), so the browser
    // blocked the cross-origin <img> with
    // ERR_BLOCKED_BY_RESPONSE.NotSameOrigin — while curl (no CORP
    // enforcement) happily returned 200. The logo is public branding
    // by design, so this route explicitly allows cross-origin embedding.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const file = await this.settingsService.getLogo();
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    // Phase 4 — the logo may live in the database (no file on disk);
    // send the bytes directly instead of streaming a file path.
    if (file.bytes) {
      res.send(file.bytes);
      return;
    }
    createReadStream(file.filePath).pipe(res);
  }

  @Post('logo')
  @ApiBearerAuth('access-token')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_LOGO_BYTES },
      fileFilter: (_req, file, cb) => {
        if (file.mimetype === 'image/jpeg' || file.mimetype === 'image/png') {
          cb(null, true);
        } else {
          cb(new BadRequestException('Logo must be a JPG or PNG image'), false);
        }
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload the school logo (JPG/PNG, max 2 MB)' })
  uploadLogo(@CurrentUser() actor: AuthenticatedUser, @UploadedFile() file: Express.Multer.File) {
    return this.settingsService.uploadLogo(actor.id, file);
  }

  @Delete('logo')
  @ApiBearerAuth('access-token')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Remove the school logo' })
  async deleteLogo(@CurrentUser() actor: AuthenticatedUser): Promise<{ hasLogo: boolean }> {
    await this.settingsService.deleteLogo(actor.id);
    return { hasLogo: false };
  }

  @Get()
  @ApiBearerAuth('access-token')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Full settings row (admins)' })
  getFull() {
    return this.settingsService.getFull();
  }

  @Patch()
  @ApiBearerAuth('access-token')
  @UseGuards(RolesGuard)
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Update school branding, currency, locale (admins)' })
  update(@CurrentUser() actor: AuthenticatedUser, @Body() dto: UpdateSettingsDto) {
    return this.settingsService.update(actor.id, dto);
  }
}
