import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { normalizeLocale, type UserRole } from '@rodno/shared';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type JwtUser } from '../auth/current-user.decorator';
import { AccessService, type AdminUserDto, type PendingUserDto } from './access.service';

class AssignDto {
  @IsUUID()
  individualId: string;
}

const ROLES: UserRole[] = ['admin', 'member', 'viewer'];

class CreateAccountDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName: string;

  @IsString()
  @MaxLength(100)
  lastName: string;

  @IsIn(ROLES)
  role: UserRole;

  @IsOptional()
  @IsUUID()
  individualId?: string | null;

  @IsIn(['pl', 'en', 'de'])
  locale: string;
}

class RoleDto {
  @IsIn(ROLES)
  role: UserRole;
}

/** Panel administracyjny kont - tylko rola admin. */
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly access: AccessService) {}

  /** Wszystkie konta: zaproszone i aktywne, z powiązaną osobą. */
  @Get()
  list(@CurrentUser() me: JwtUser): Promise<AdminUserDto[]> {
    return this.access.listAllUsers(normalizeLocale(me.locale));
  }

  /** Kolejka: konta ze zweryfikowanym mailem, czekające na przypisanie do osoby. */
  @Get('pending')
  pending(): Promise<PendingUserDto[]> {
    return this.access.listPending();
  }

  /** Nowe konto (bez hasła) + mail z zaproszeniem do ustawienia hasła. Duplikat e-maila: 409. */
  @Post()
  create(@CurrentUser() me: JwtUser, @Body() dto: CreateAccountDto): Promise<AdminUserDto> {
    return this.access.createAccount(dto, normalizeLocale(me.locale));
  }

  /** Zmiana roli: admin | member (edytor) | viewer (tylko odczyt). Własnej roli admina nie można odebrać. */
  @Patch(':id/role')
  changeRole(
    @CurrentUser() me: JwtUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RoleDto,
  ): Promise<AdminUserDto> {
    return this.access.changeRole(id, dto.role, me.sub, normalizeLocale(me.locale));
  }

  /** Ponowne zaproszenie dla konta, które jeszcze nie ustawiło hasła (409, jeśli ustawiło). */
  @Post(':id/resend-invite')
  @HttpCode(200)
  resendInvite(
    @CurrentUser() me: JwtUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<AdminUserDto> {
    return this.access.resendInvite(id, normalizeLocale(me.locale));
  }

  /** Przypnij/zmień osobę powiązaną z kontem (pierwsza aktywacja → mail powiadamiający). */
  @Patch(':id/individual')
  assign(
    @CurrentUser() me: JwtUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignDto,
  ): Promise<AdminUserDto> {
    return this.access.assignIndividual(id, dto.individualId, normalizeLocale(me.locale));
  }

  /** Usuń konto (nie można własnego). */
  @Delete(':id')
  remove(
    @CurrentUser() me: JwtUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    return this.access.deleteUser(id, me.sub);
  }
}
