import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { AuthService } from '../../common/auth/auth.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Perm, Public } from '../../common/decorators/auth.decorators';
import type { UserContext } from '../../common/auth/user-context';

class LoginDto {
  @IsString()
  @IsNotEmpty({ message: '用户名不能为空' })
  @MaxLength(64)
  username!: string;

  @IsString()
  @IsNotEmpty({ message: '密码不能为空' })
  @MaxLength(64)
  password!: string;
}

class SmsSendDto {
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @IsIn(['customer', 'staff'])
  app!: 'customer' | 'staff';
}

class SmsLoginDto extends SmsSendDto {
  @IsString()
  @IsNotEmpty()
  code!: string;
}

class WxLoginDto {
  @IsString()
  @IsNotEmpty()
  code!: string;

  @IsIn(['customer', 'staff'])
  app!: 'customer' | 'staff';
}

class RefreshDto {
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;
}

class ChangePwdDto {
  @IsString()
  @IsNotEmpty({ message: '当前口令不能为空' })
  @MaxLength(64)
  oldPassword!: string;

  @IsString()
  @IsNotEmpty({ message: '新口令不能为空' })
  @MaxLength(64)
  newPassword!: string;
}

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private ip(req: Request): string {
    return ((req.headers['x-forwarded-for'] as string)?.split(',')[0] ?? req.ip ?? '-').trim();
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: '后台账号密码登录' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto.username, dto.password, this.ip(req), req.headers['user-agent'] ?? '');
  }

  @Public()
  @Post('sms-send')
  @ApiOperation({ summary: '发送短信验证码（H5 备份端）' })
  smsSend(@Body() dto: SmsSendDto) {
    return this.auth.sendSms(dto.phone, dto.app);
  }

  @Public()
  @Post('sms-login')
  @ApiOperation({ summary: '手机号验证码登录（客户/业务员）' })
  smsLogin(@Body() dto: SmsLoginDto, @Req() req: Request) {
    return this.auth.smsLogin(dto.phone, dto.code, dto.app, this.ip(req));
  }

  @Public()
  @Post('wx-login')
  @ApiOperation({ summary: '微信小程序登录（需配置 WX_APPID）' })
  wxLogin(@Body() dto: WxLoginDto, @Req() req: Request) {
    return this.auth.wxLogin(dto.code, dto.app, this.ip(req));
  }

  @Public()
  @Post('refresh')
  @ApiOperation({ summary: '刷新访问令牌' })
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @ApiOperation({ summary: '登出（accessToken 加入黑名单）' })
  logout(@CurrentUser() user: UserContext, @Req() req: Request) {
    const payload = (req as Request & { tokenPayload?: { jti: string; exp?: number } }).tokenPayload;
    return this.auth.logout(user, payload?.jti ?? '', payload?.exp ?? Math.floor(Date.now() / 1000) + 60);
  }

  @Post('change-password')
  @ApiOperation({ summary: '修改当前账号口令（首登强制）' })
  changePassword(@Body() dto: ChangePwdDto, @CurrentUser() user: UserContext) {
    return this.auth.changePassword(user, dto.oldPassword, dto.newPassword);
  }

  @Get('profile')
  @Perm()
  @ApiOperation({ summary: '当前用户信息、角色、权限点' })
  profile(@CurrentUser() user: UserContext) {
    return {
      userId: user.userId,
      username: user.username,
      name: user.name,
      type: user.type,
      isSuper: user.isSuper,
      roles: user.roleCodes,
      perms: user.perms,
      orgIds: user.orgIds,
      primaryOrgId: user.primaryOrgId,
      customerId: user.customerId ?? null,
      dataScopes: user.dataScopes,
      mustChangePassword: user.mustChangePwd === true,
    };
  }
}
